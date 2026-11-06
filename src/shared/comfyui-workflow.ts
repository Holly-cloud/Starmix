/**
 * ComfyUI UI 工作流 → API 工作流 转换器
 *
 * ComfyUI 桌面版保存的是 UI 格式，而 POST /prompt 只吃 API 格式
 * （{ "节点ID": { inputs, class_type } }）。转换要处理三件事：
 *
 * ── 1) 子图（subgraph）展开 ─────────────────────────────────────────
 * UI 格式里子图是一个 `type` 为 UUID 的节点，真实节点在 `definitions.subgraphs` 里，
 * 且**子图内部的 links 用对象格式**（父级用数组格式）：
 *   子图 link: { id, origin_id, origin_slot, target_id, target_slot, type }
 *   父级 link: [ linkId, originId, originSlot, targetId, targetSlot, type ]
 *
 * 子图有两个虚拟节点（不出现在 sg.nodes 里）：
 *   -10 = 入口：link 的 origin_id 为 -10，origin_slot = 该输入在 sg.inputs 里的序号
 *   -20 = 出口：link 的 target_id 为 -20，origin_id = 内部产出节点
 *
 * 展开做法：把子图内部节点摊平到顶层（ID 加前缀防撞号），
 * 再用「来源解析」把外部连线接到摊平后的节点上。
 *
 * ── 2) widgets_values 对齐 ─────────────────────────────────────────
 * `widgets_values` 是扁平数组，只含「有 widget 的输入」的值，
 * 顺序对应节点 inputs 数组中带 widget 的项（**不是** object_info 的声明顺序）。
 * 已连线的输入在 widgets_values 里仍占一位（值被忽略）。
 *
 * ── 3) 连线 ───────────────────────────────────────────────────────
 * API 里连线写成 ["上游节点ID", 输出口序号]。
 */

// ── 类型 ────────────────────────────────────────────────────────────

/** UI 格式的节点输入口 */
export interface UiNodeInput {
  name: string;
  type?: string;
  link?: number | null;
  widget?: { name: string };
  shape?: number;
  label?: string;
  localized_name?: string;
}

/** UI 格式的节点 */
export interface UiNode {
  id: number;
  type: string;
  title?: string;
  mode?: number;
  inputs?: UiNodeInput[];
  outputs?: Array<{ name: string; type?: string; links?: number[] }>;
  widgets_values?: unknown[];
}

/** UI 格式的父级连线：[linkId, originId, originSlot, targetId, targetSlot, type] */
export type UiLink = [number, number, number, number, number, string];

/** UI 格式的子图连线（对象格式） */
export interface UiSubgraphLink {
  id: number;
  origin_id: number;
  origin_slot: number;
  target_id: number;
  target_slot: number;
  type: string;
}

/** UI 格式的子图端口 */
export interface UiSubgraphPort {
  id?: string;
  name: string;
  type?: string;
  label?: string;
  localized_name?: string;
  linkIds?: number[];
}

/** UI 格式的子图 */
export interface UiSubgraph {
  id: string;
  name?: string;
  nodes?: UiNode[];
  links?: UiSubgraphLink[];
  inputs?: UiSubgraphPort[];
  outputs?: UiSubgraphPort[];
}

/** UI 格式的工作流 */
export interface UiWorkflow {
  nodes?: UiNode[];
  links?: UiLink[];
  definitions?: { subgraphs?: UiSubgraph[] };
  [k: string]: unknown;
}

/** API 格式的节点 */
export interface ApiNode {
  inputs: Record<string, unknown>;
  class_type: string;
  _meta?: { title?: string };
}

/** API 格式的工作流 */
export type ApiWorkflow = Record<string, ApiNode>;

/**
 * 子图内部节点的 id 前缀。
 *
 * 摊平子图时，内部节点被改名为 `sg<子图 id 前 8 位>_<原 id>`，
 * 见 `flattenSubgraph`。所以**看到这个前缀就知道它藏在子图里**。
 *
 * 为什么靠前缀认：工作流存到磁盘时只有摊平后的 API 格式，
 * 层级信息除了 id 前缀没有别处可查。
 */
const SUBGRAPH_ID = /^sg[0-9a-z]{1,8}_/i;

/** 这个节点是不是子图内部的（不在最外层） */
export function isSubgraphNodeId(id: string): boolean {
  return SUBGRAPH_ID.test(id);
}

/**
 * 取子图分组键：同一个子图里的节点共用同一个前缀。
 *
 * 界面据此把散开的内部节点收成「一个子图」，而不是 21 个平铺的节点。
 * 不在子图里就返回空串。
 */
export function subgraphKeyOf(id: string): string {
  return id.match(SUBGRAPH_ID)?.[0] ?? '';
}

/** /object_info 的节点定义（只声明用到的部分） */
export interface ObjectInfoNode {
  category?: string;
  input?: {
    required?: Record<string, unknown>;
    optional?: Record<string, unknown>;
  };
}

/** /object_info 全体 */
export type ObjectInfo = Record<string, ObjectInfoNode>;

/** 连线来源：某个节点的某个输出口，或外部 widget 字面量 */
type Source =
  | { kind: 'node'; id: string }
  | { kind: 'sgIn'; sgId: string; index: number; usageId: string };

/** 解析出的来源：节点输出口，或字面量 */
type ResolvedSource = { id: string; slot: number } | unknown | null;

interface FlatLink {
  origin: Source;
  originSlot: number;
  target: { kind: 'node'; id: string };
  targetSlot: number;
  type?: string;
}

interface RawNodeRef {
  raw: UiNode;
}

interface SubgraphUsage {
  sgId: string;
  prefix: string;
  node: UiNode;
}

interface Ctx {
  api: ApiWorkflow;
  rawNodes: Map<string, RawNodeRef>;
  objectInfo?: ObjectInfo;
  warnings: string[];
  sgDefs: Map<string, UiSubgraph>;
  sgUsage: Map<string, SubgraphUsage>;
  sgOutMap: Map<string, { nodeId: string; slot: number }>;
  parentLinks: Map<number, { originId: number; originSlot: number }>;
}

/** 转换结果 */
export interface UiToApiResult {
  api: ApiWorkflow;
  warnings: string[];
}

// ── 主入口 ──────────────────────────────────────────────────────────

/**
 * UI 格式工作流 → API 格式工作流
 *
 * @param ui UI 格式工作流
 * @param objectInfo 可选，/object_info 返回值，用于类型校验与槽位宽度判断
 */
export function uiToApi(ui: UiWorkflow, objectInfo?: ObjectInfo): UiToApiResult {
  if (!ui || !Array.isArray(ui.nodes)) throw new Error('不是 UI 工作流：缺少 nodes 数组');

  const ctx: Ctx = {
    api: {},
    rawNodes: new Map(),
    objectInfo,
    warnings: [],
    sgDefs: new Map(),
    sgUsage: new Map(),
    sgOutMap: new Map(),
    parentLinks: new Map(),
  };

  for (const sg of ui?.definitions?.subgraphs || []) ctx.sgDefs.set(sg.id, sg);

  // ── 阶段 A：扁平化所有节点（含子图内部），收集链接 ──
  const flatLinks: FlatLink[] = [];

  for (const l of ui.links || []) {
    ctx.parentLinks.set(l[0], { originId: l[1], originSlot: l[2] });
    flatLinks.push({
      origin: { kind: 'node', id: String(l[1]) },
      originSlot: l[2],
      target: { kind: 'node', id: String(l[3]) },
      targetSlot: l[4],
      type: l[5],
    });
  }

  flattenNodes(ctx, ui.nodes, '', flatLinks);

  // ── 阶段 B：按链接表接线 ──
  for (const n of flatLinks) {
    const target = ctx.rawNodes.get(n.target.id);
    if (!target) continue;
    const inp = (target.raw.inputs || [])[n.targetSlot];
    if (!inp) continue;

    const src = resolveSource(ctx, n.origin, n.originSlot);
    if (src && typeof src === 'object' && 'id' in src && 'slot' in src) {
      // 来自某个节点的输出
      ctx.api[n.target.id].inputs[inp.name] = [src.id, src.slot];
    } else if (src !== null && src !== undefined) {
      // 来自外部 widget 字面量
      ctx.api[n.target.id].inputs[inp.name] = src;
    }
  }

  // ── 阶段 C：填 widget 字面量 ──
  for (const [id, ref] of ctx.rawNodes) {
    const node = ctx.api[id];
    if (!node) continue;
    const widgets = ref.raw.widgets_values || [];
    const widgetInputs = (ref.raw.inputs || []).filter((i) => i.widget);
    let wi = 0;
    for (const inp of widgetInputs) {
      // 该槽位在 widgets_values 里占几个位置：
      // object_info 标了 control_after_generate 的字段占 2 个（值 + "fixed"/"increment"…）
      const width = hasControlAfterGenerate(ctx.objectInfo, node.class_type, inp.name) ? 2 : 1;
      if (inp.link != null) { wi += width; continue; }   // 已连线，值被忽略，但占位
      const v = widgets[wi];
      wi += width;
      if (v === undefined) continue;
      node.inputs[inp.name] = v;
    }
    // 多出来的 widget（未在 inputs 里声明）
    if (wi < widgets.length) {
      const spare = (ref.raw.inputs || []).find((i) => i.widget && node.inputs[i.name] === undefined);
      if (spare) node.inputs[spare.name] = widgets[wi];
    }

    if (ctx.objectInfo) {
      const r = validateNode(node, ctx.objectInfo);
      if (!r.ok) ctx.warnings.push(`节点 ${id} (${node.class_type}): ${r.problems.join('; ')}`);
    }
  }

  return { api: ctx.api, warnings: ctx.warnings };
}

// ── 内部实现 ────────────────────────────────────────────────────────

/**
 * 把节点摊平进 ctx.rawNodes / ctx.api。
 * @param prefix ID 前缀
 */
function flattenNodes(ctx: Ctx, nodes: UiNode[], prefix: string, flatLinks: FlatLink[]): void {
  for (const n of nodes) {
    if (n.mode === 4 || n.mode === 2) continue; // 跳过被绕过/静音的节点
    const id = prefix + n.id;

    if (ctx.sgDefs.has(n.type)) {
      flattenSubgraph(ctx, n, ctx.sgDefs.get(n.type)!, prefix, flatLinks);
      continue;
    }

    ctx.rawNodes.set(id, { raw: n });
    ctx.api[id] = { inputs: {}, class_type: n.type, _meta: { title: n.title || n.type } };
  }
}

/** 展开一个子图节点 */
function flattenSubgraph(ctx: Ctx, subNode: UiNode, sg: UiSubgraph, parentPrefix: string, flatLinks: FlatLink[]): void {
  const prefix = `${parentPrefix}sg${sg.id.slice(0, 8)}_`;
  ctx.sgUsage.set(parentPrefix + subNode.id, { sgId: sg.id, prefix, node: subNode });

  const sgLinks = new Map<number, UiSubgraphLink>();
  for (const l of sg.links || []) sgLinks.set(l.id, l);

  // 内部节点摊平
  flattenNodes(ctx, sg.nodes || [], prefix, flatLinks);

  // 子图出口登记：sg.outputs[i].linkIds → 内部产出节点
  for (let i = 0; i < (sg.outputs || []).length; i++) {
    for (const lid of sg.outputs![i].linkIds || []) {
      const l = sgLinks.get(lid);
      if (!l || l.target_id !== -20) continue;
      ctx.sgOutMap.set(`${sg.id}|${i}|${parentPrefix + subNode.id}`, {
        nodeId: prefix + l.origin_id,
        slot: l.origin_slot,
      });
    }
  }

  // 内部链接
  for (const l of sg.links || []) {
    if (l.target_id === -20) continue; // 出口已登记
    flatLinks.push({
      origin: l.origin_id === -10
        ? { kind: 'sgIn', sgId: sg.id, index: l.origin_slot, usageId: parentPrefix + subNode.id }
        : { kind: 'node', id: prefix + l.origin_id },
      originSlot: l.origin_slot,
      target: { kind: 'node', id: prefix + l.target_id },
      targetSlot: l.target_slot,
      type: l.type,
    });
  }
}

/**
 * 解析连线来源。
 * 返回 { id, slot } 表示来自某个节点的某个输出口；
 * 返回原始值表示来自外部 widget 字面量；
 * 返回 null 表示无来源。
 */
function resolveSource(ctx: Ctx, origin: Source, originSlot: number): ResolvedSource {
  if (origin.kind === 'node') {
    // 起点是子图节点 → 实际来源是子图内部产出
    const usage = ctx.sgUsage.get(origin.id);
    if (usage) {
      const out = ctx.sgOutMap.get(`${usage.sgId}|${originSlot}|${origin.id}`);
      if (!out) return null;
      return { id: out.nodeId, slot: out.slot };
    }
    return { id: origin.id, slot: originSlot };
  }

  // 子图输入
  const usage = ctx.sgUsage.get(origin.usageId);
  if (!usage) return null;
  const parentNode = usage.node;
  const extIn = (parentNode.inputs || [])[origin.index];
  if (!extIn) return null;

  // 外部有连线 → 追到父级链接的起点
  if (extIn.link != null) {
    const pl = ctx.parentLinks.get(extIn.link);
    if (!pl) return null;
    return resolveSource(ctx, { kind: 'node', id: String(pl.originId) }, pl.originSlot);
  }

  // 外部是 widget → 取字面量
  if (extIn.widget) {
    const widgetInputs = (parentNode.inputs || []).filter((i) => i.widget);
    const idx = widgetInputs.indexOf(extIn);
    const widgets = parentNode.widgets_values || [];
    return widgets[idx];
  }
  return null;
}

/**
 * 该字段是否带 control_after_generate（seed 类）。
 * 这类字段在 UI 的 widgets_values 里占 **两个**位置：值本身 + 控制后行为
 * （"fixed" / "increment" / "decrement" / "randomize"）。
 */
function hasControlAfterGenerate(objectInfo: ObjectInfo | undefined, classType: string, fieldName: string): boolean {
  const def = objectInfo?.[classType];
  if (!def) return false;
  for (const sec of [def.input?.required, def.input?.optional]) {
    const s = sec?.[fieldName];
    if (Array.isArray(s) && (s[1] as { control_after_generate?: boolean } | undefined)?.control_after_generate) return true;
  }
  return false;
}

/** 用 object_info 校验节点输入类型；不符只记录不抛，避免卡死整条流水线 */
export function validateNode(node: ApiNode, objectInfo: ObjectInfo): { ok: boolean; problems: string[] } {
  const def = objectInfo[node.class_type];
  if (!def) return { ok: false, problems: [`未知节点类型 ${node.class_type}`] };
  const spec = { ...(def.input?.required || {}), ...(def.input?.optional || {}) };
  const problems: string[] = [];
  for (const [k, v] of Object.entries(node.inputs)) {
    const s = spec[k];
    if (!s) continue;
    const type = Array.isArray(s) ? s[0] : s;
    if (Array.isArray(v)) continue;
    if (type === 'INT' && typeof v === 'number' && !Number.isInteger(v)) problems.push(`${k} 应为整数`);
    if (type === 'FLOAT' && typeof v === 'number' && !Number.isFinite(v)) problems.push(`${k} 应为数字`);
    if (type === 'STRING' && typeof v === 'number' && !Number.isInteger(v)) problems.push(`${k} 应为字符串，实际是数字`);
    if (type === 'BOOLEAN' && typeof v !== 'boolean') problems.push(`${k} 应为布尔`);
  }
  return { ok: problems.length === 0, problems };
}

/** 从 API 工作流里找出所有 class_type */
export function classTypes(api: ApiWorkflow): string[] {
  return Object.values(api).map((v) => v.class_type);
}

/**
 * 找提示词节点：input 里有 prompt/text/positive/caption 之类字段，且值是字符串。
 * 排除 negative。
 */
export function findPromptNode(api: ApiWorkflow): { id: string; field: string; value: string } | null {
  for (const [id, v] of Object.entries(api)) {
    for (const [k, val] of Object.entries(v.inputs || {})) {
      if (typeof val !== 'string') continue;
      if (/negative/i.test(k)) continue;
      if (/prompt|text|positive|caption|system/i.test(k)) return { id, field: k, value: val };
    }
  }
  return null;
}

/** 找图片输入节点（LoadImage / LoadImageOutput 等） */
export function findImageInputNodes(api: ApiWorkflow): Array<{ id: string; field: string; value: unknown }> {
  return Object.entries(api)
    .filter(([, v]) => /^LoadImage/.test(v.class_type))
    .map(([id, v]) => {
      const field = Object.keys(v.inputs)[0];
      return { id, field, value: v.inputs[field] };
    });
}

/** 找输出节点 */
export function findOutputNodes(api: ApiWorkflow): Array<{ id: string; class_type: string; inputs: Record<string, unknown> }> {
  return Object.entries(api)
    .filter(([, v]) => /SaveImage|VHS_VideoCombine|SaveAudio|Preview/.test(v.class_type))
    .map(([id, v]) => ({ id, class_type: v.class_type, inputs: v.inputs }));
}
