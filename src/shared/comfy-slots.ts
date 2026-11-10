// 工作流的槽位语义：哪些位置是「提示词」「时长」「画幅」…
//
// 为什么要有这一层：
//   Starmix 要往工作流里填参数，但工作流本身不知道 Starmix 的概念。
//   原来这套规则藏在生成代码里（按字段名猜），用户既看不见也改不了——
//   猜错了只能靠猜，比如工作流里有三个文本槽，到底填了哪个没人知道。
//
// 现在规则集中在这里，界面用它来展示「哪些位置会被改」，
// 生成时也用它来填。同一份规则，所见即所得。
//
// 关键约定：识别是**候选**而非定论。界面会把所有候选摆出来让人选，
// 选定的存成绑定；生成时优先按绑定走，没有绑定才回落到自动匹配。

import type { ApiWorkflow, ObjectInfo } from './comfyui-workflow';
import { isSubgraphNodeId } from './comfyui-workflow';
import { fieldLabel } from './comfy-glossary';

/** Starmix 会往工作流里填的几类参数 */
export type SlotKind = 'prompt' | 'negative' | 'duration' | 'aspect' | 'width' | 'height' | 'seed' | 'reference';

/** 槽位的中文名，界面直接用 */
export const SLOT_LABEL: Record<SlotKind, string> = {
  prompt: '提示词',
  negative: '负提示词',
  duration: '时长（秒）',
  aspect: '画幅',
  width: '宽',
  height: '高',
  seed: '随机种子',
  reference: '参考图',
};

/** 能不能自动填（有些槽位要人来定） */
export const SLOT_FILLABLE: Record<SlotKind, boolean> = {
  prompt: true,
  negative: false,
  duration: true,
  aspect: true,
  width: true,
  height: true,
  seed: false,
  reference: false,
};

/** 一个可填的位置 */
export interface SlotCandidate {
  /** 节点 id */
  nodeId: string;
  /** 节点里的字段名 */
  field: string;
  /** 节点类型 */
  classType: string;
  /** 节点标题（界面显示用） */
  title: string;
  /** 这个位置现在的值 */
  value: unknown;
  /** 值是连线时，指向哪个节点 */
  linkedFrom?: string;
}

/** 槽位分析结果 */
export interface SlotAnalysis {
  /** 每类语义各自有哪些候选 */
  candidates: Record<SlotKind, SlotCandidate[]>;
  /**
   * 自动匹配的建议绑定：每类语义挑一个最可能的。
   * 只是建议，用户可以在界面上改。
   */
  suggested: Partial<Record<SlotKind, { nodeId: string; field: string }>>;
  /** 这次分析有没有「说不准」的地方，界面上要如实告诉用户 */
  notes: string[];
}

/** 用户指定的绑定：语义 → 具体位置 */
export type SlotBindings = Partial<Record<SlotKind, { nodeId: string; field: string }>>;

/** 节点清单项，给界面画结构图用 */
export interface WorkflowNodeView {
  id: string;
  classType: string;
  title: string;
  /** 这个节点属于哪一组 */
  group: NodeGroup;
  /** 是不是子图内部的节点（不在最外层） */
  isSubgraph: boolean;
  /** 节点的输入参数（值是连线时显示连线来源） */
  inputs: Array<{ field: string; label: string; value: unknown; linkedFrom?: string }>;
  /** 这个节点上被识别成槽位的位置 */
  slots: Array<{ kind: SlotKind; field: string }>;
}

/** 节点分组：按作用分，方便人扫一眼 */
export type NodeGroup = 'model' | 'prompt' | 'sampling' | 'output' | 'other';

/** 分组的中文名 */
export const GROUP_LABEL: Record<NodeGroup, string> = {
  model: '模型',
  prompt: '提示词',
  sampling: '采样',
  output: '输出',
  other: '其他',
};

/**
 * 算出一个工作流有哪些槽位候选。
 *
 * @param api API 格式的工作流
 * @param objectInfo ComfyUI 的节点定义，用来判断下拉候选与字段类型；没有也不影响识别
 */
export function analyzeSlots(api: ApiWorkflow, objectInfo?: ObjectInfo | null): SlotAnalysis {
  const candidates: Record<SlotKind, SlotCandidate[]> = {
    prompt: [],
    negative: [],
    duration: [],
    aspect: [],
    width: [],
    height: [],
    seed: [],
    reference: [],
  };
  const notes: string[] = [];

  for (const [nodeId, node] of Object.entries(api)) {
    const inputs = node.inputs ?? {};
    const title = node._meta?.title || node.class_type;

    for (const [field, value] of Object.entries(inputs)) {
      // 连线值是 [节点id, 槽位]，不是字面量
      const isLink = Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
      const linkedFrom = isLink ? (value as [string, number])[0] : undefined;
      const literal = isLink ? undefined : value;

      const kind = classifySlot({
        nodeId,
        node,
        field,
        value: literal,
        isLink: Boolean(isLink),
        objectInfo,
      });
      if (!kind) continue;

      candidates[kind].push({
        nodeId,
        field,
        classType: node.class_type,
        title,
        value: literal,
        linkedFrom,
      });
    }
  }

  const suggested = pickSuggestions(candidates, notes);
  return { candidates, suggested, notes };
}

/** 判断一个位置属于哪类语义槽位 */
function classifySlot(input: {
  nodeId: string;
  node: { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } };
  field: string;
  value: unknown;
  isLink: boolean;
  objectInfo?: ObjectInfo | null;
}): SlotKind | null {
  const { node, field, value, isLink } = input;
  const title = node._meta?.title ?? '';
  const isString = typeof value === 'string';
  const isNumber = typeof value === 'number';

  // ── 负提示词 ──
  if (isString && /negative|neg_prompt/i.test(field)) return 'negative';

  // ── 提示词（包装节点）──
  // ComfyUI 里提示词常常装在一个 PrimitiveString* 里，字段名只是无意义的
  // `value`，真正的意思写在标题上（`Input Text (Prompt)`）。
  // 这种情况只能靠标题认，和下面时长那条一个道理。
  if (isString && field === 'value' && /^Primitive(String|Text)/.test(node.class_type)) {
    if (/negative|负向|负面/i.test(title)) return 'negative';
    if (/prompt|提示词|text|描述|文案/i.test(title)) return 'prompt';
  }

  // ── 提示词 ──
  // 排除明显不是提示词的字段：文件名、模型名这些也是字符串
  if (isString && /prompt|text|positive|caption/i.test(field)) {
    if (/filename|prefix|model|ckpt|vae|unet|clip_name|sampler|scheduler|device|dtype/i.test(field)) {
      return null;
    }
    return 'prompt';
  }

  // ── 时长 ──
  if (isNumber && /duration|seconds|sec\b|dur\b|length/i.test(field)) return 'duration';
  // 也可能是 PrimitiveFloat 节点，字段就叫 value，靠标题判断
  if (
    isNumber &&
    field === 'value' &&
    /^Primitive(Float|Int)$/.test(node.class_type) &&
    /时长|秒|duration|length/i.test(title)
  ) {
    return 'duration';
  }

  // ── 画幅 ──
  if (isString && /aspect|ratio/i.test(field)) return 'aspect';

  // ── 宽高 ──
  if (isNumber && field === 'width') return 'width';
  if (isNumber && field === 'height') return 'height';

  // ── 种子 ──
  if (isNumber && /seed|random/i.test(field)) return 'seed';

  // ── 参考图 ──
  if (/^LoadImage/.test(node.class_type) && /image|filename/i.test(field)) {
    // 连线过来的不算（那是上游算出来的图）
    if (!isLink) return 'reference';
  }

  return null;
}

/** 每类语义挑一个最可能的当建议 */
function pickSuggestions(
  candidates: Record<SlotKind, SlotCandidate[]>,
  notes: string[],
): Partial<Record<SlotKind, { nodeId: string; field: string }>> {
  const suggested: Partial<Record<SlotKind, { nodeId: string; field: string }>> = {};

  for (const kind of Object.keys(candidates) as SlotKind[]) {
    const list = candidates[kind];
    if (!list.length) continue;
    // 提示词类：字段名越像正提示词越优先（positive > prompt > text）
    if (kind === 'prompt' || kind === 'negative') {
      const score = (item: SlotCandidate): number => {
        let s = 0;
        if (/positive/i.test(item.field)) s += 10;
        if (/^prompt$/i.test(item.field)) s += 8;
        if (/caption/i.test(item.field)) s += 6;
        if (/text/i.test(item.field)) s += 4;
        // 标题里带「系统」「改写」的多半不是最终提示词
        if (/系统|改写|system|rewrite/i.test(item.title)) s -= 5;
        return s;
      };
      const sorted = [...list].sort((a, b) => score(b) - score(a));
      suggested[kind] = { nodeId: sorted[0].nodeId, field: sorted[0].field };
      if (list.length > 1) {
        notes.push(`${SLOT_LABEL[kind]}有 ${list.length} 个位置，默认选了「${sorted[0].title}」，可以改`);
      }
      continue;
    }

    suggested[kind] = { nodeId: list[0].nodeId, field: list[0].field };
    if (list.length > 1) {
      notes.push(`${SLOT_LABEL[kind]}有 ${list.length} 个位置，默认选了「${list[0].title}」，可以改`);
    }
  }

  if (!suggested.prompt) {
    notes.push('没找到提示词位置，生成出来的画面不会跟着提示词走');
  }
  return suggested;
}

/** 生成节点清单，给界面画结构用 */
export function workflowNodeViews(api: ApiWorkflow, analysis: SlotAnalysis): WorkflowNodeView[] {
  const slotByNode = new Map<string, Array<{ kind: SlotKind; field: string }>>();
  for (const kind of Object.keys(analysis.candidates) as SlotKind[]) {
    for (const candidate of analysis.candidates[kind]) {
      const list = slotByNode.get(candidate.nodeId) ?? [];
      list.push({ kind, field: candidate.field });
      slotByNode.set(candidate.nodeId, list);
    }
  }

  return Object.entries(api).map(([id, node]) => {
    const inputs = node.inputs ?? {};
    return {
      id,
      classType: node.class_type,
      title: node._meta?.title || node.class_type,
      group: classifyGroup(node.class_type, node._meta?.title ?? ''),
      isSubgraph: isSubgraphNodeId(id),
      inputs: Object.entries(inputs).map(([field, value]) => {
        const isLink = Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
        return {
          field,
          label: fieldLabel(field),
          value: isLink ? undefined : value,
          linkedFrom: isLink ? (value as [string, number])[0] : undefined,
        };
      }),
      slots: slotByNode.get(id) ?? [],
    };
  });
}

/** 节点属于哪一组 */
function classifyGroup(classType: string, title: string): NodeGroup {
  if (/SaveImage|SaveVideo|VideoCombine|SaveAudio|Preview|VHS_/i.test(classType)) return 'output';
  if (/Loader|UNET|CLIP|VAE|Checkpoint|Model/i.test(classType)) return 'model';
  if (/TextEncode|TextGenerate|CLIPText|Prompt/i.test(classType) || /提示词|改写/i.test(title)) return 'prompt';
  if (/KSampler|Sampler|Scheduler|Guider|Latent/i.test(classType)) return 'sampling';
  return 'other';
}

/**
 * 按绑定往工作流里填参数。
 *
 * 有绑定就按绑定的来；没有绑定就用自动匹配的建议。
 * 返回实际填了哪些位置，界面可以据此说明「这次改了哪里」。
 */
export function applySlots(
  api: ApiWorkflow,
  request: {
    prompt: string;
    durationSeconds: number;
    aspectRatio: string;
    resolution: string;
    /** 参考图：ComfyUI 那边已经上传好的文件名 */
    referenceFiles?: string[];
  },
  analysis: SlotAnalysis,
  bindings: SlotBindings | null,
  objectInfo?: ObjectInfo | null,
): { filled: Array<{ kind: SlotKind; nodeId: string; field: string; value: unknown }>; warnings: string[] } {
  const warnings: string[] = [];
  const filled: Array<{ kind: SlotKind; nodeId: string; field: string; value: unknown }> = [];

  const target = (kind: SlotKind): SlotCandidate | null => {
    // 绑定优先
    const bound = bindings?.[kind];
    if (bound) {
      const found = analysis.candidates[kind].find(
        (item) => item.nodeId === bound.nodeId && item.field === bound.field,
      );
      if (found) return found;
      warnings.push(`${SLOT_LABEL[kind]}的绑定指向了不存在的位置，改用自动匹配`);
    }
    const suggestion = analysis.suggested[kind];
    if (!suggestion) return null;
    return (
      analysis.candidates[kind].find(
        (item) => item.nodeId === suggestion.nodeId && item.field === suggestion.field,
      ) ?? null
    );
  };

  const setValue = (kind: SlotKind, value: unknown): void => {
    const slot = target(kind);
    if (!slot) return;
    const node = api[slot.nodeId];
    if (!node) return;
    node.inputs[slot.field] = value;
    filled.push({ kind, nodeId: slot.nodeId, field: slot.field, value });
  };

  // ── 提示词 ──
  if (request.prompt.trim()) {
    setValue('prompt', request.prompt);
  }

  // ── 时长 ──
  setValue('duration', request.durationSeconds);

  // ── 参考图 ──
  // 有图就填进 LoadImage 槽位；没有图就别动（工作流里原来的图保留）
  const referenceFiles = request.referenceFiles ?? [];
  if (referenceFiles.length) {
    // 一个工作流可能留了多个放参考图的位置（r2v 常见：人物一张、场景一张）。
    // 绑定了就只填那一个；没绑定就按候选顺序依次填，多出来的图如实说出来。
    const bound = bindings?.reference;
    const slots = bound
      ? analysis.candidates.reference.filter(
          (item) => item.nodeId === bound.nodeId && item.field === bound.field,
        )
      : analysis.candidates.reference;

    if (!slots.length) {
      warnings.push('这个工作流里没有找到放参考图的位置，参考图没用上');
    } else {
      const used = Math.min(slots.length, referenceFiles.length);
      for (let index = 0; index < used; index += 1) {
        const slot = slots[index];
        const node = api[slot.nodeId];
        if (!node) continue;
        node.inputs[slot.field] = referenceFiles[index];
        filled.push({
          kind: 'reference',
          nodeId: slot.nodeId,
          field: slot.field,
          value: referenceFiles[index],
        });
      }
      if (referenceFiles.length > used) {
        warnings.push(
          `有 ${referenceFiles.length} 张参考图，这个工作流只留了 ${used} 个位置，多出的没用上`,
        );
      }
    }
  }

  // ── 画幅 ──
  const aspectSlot = target('aspect');
  if (aspectSlot) {
    const node = api[aspectSlot.nodeId];
    const def = objectInfo?.[node?.class_type ?? ''];
    const options = (
      def?.input?.required?.[aspectSlot.field] as { options?: string[] } | undefined
    )?.options ?? null;
    const current = typeof aspectSlot.value === 'string' ? aspectSlot.value : '';
    const next = matchRatioOption(current, request.aspectRatio, options);
    if (options && !options.includes(next)) {
      warnings.push(`画幅 ${request.aspectRatio} 不在这个工作流支持的范围内，仍用 ${current}`);
    }
    setValue('aspect', next);
  } else {
    // 没有画幅槽位，就改宽高
    const ratio = parseRatio(request.aspectRatio);
    setValue('width', ratio.width);
    setValue('height', ratio.height);
  }

  return { filled, warnings };
}

/**
 * 把某个参考图位置整段摘掉：先断开所有指向它的连线，再删节点本身。
 *
 * 为什么必须断连线：工作流里作者留下的 LoadImage 常常指向他自己机器上的文件名，
 * 提交时 ComfyUI 会做一次校验，找不到图就整份拒绝（400），连带把这一段的生成也废掉。
 * 本段没有给这张图时，正确做法是让这个位置不存在，而不是留一个指向空文件的节点。
 *
 * @returns 被摘掉的连线数（0 表示没有别的节点用到它）
 */
export function dropReferenceSlot(api: ApiWorkflow, nodeId: string): number {
  if (!api[nodeId]) return 0;
  let unlinked = 0;
  for (const [id, node] of Object.entries(api)) {
    if (id === nodeId) continue;
    for (const [field, value] of Object.entries(node.inputs ?? {})) {
      if (Array.isArray(value) && String(value[0]) === nodeId) {
        delete node.inputs[field];
        unlinked += 1;
      }
    }
  }
  delete api[nodeId];
  return unlinked;
}

/**
 * 工作流的 aspect_ratio 是下拉选项（如 '16:9 (Widescreen)'），
 * 要在候选里找最接近用户要的比例，而不是硬塞 '16:9'（那样节点不认）。
 */
export function matchRatioOption(current: string, wanted: string, options: string[] | null): string {
  const target = String(wanted || '').replace(/\s/g, '');
  const list = options?.length ? options : null;

  if (list) {
    const exact = list.find((option) => option.replace(/\s/g, '').startsWith(`${target} (`));
    if (exact) return exact;
    const loose = list.find((option) => option.replace(/\s/g, '').startsWith(target));
    if (loose) return loose;
    return current;
  }

  const hit = current.match(/^(\d+:\d+)/);
  if (!hit) return current;
  return current.startsWith(`${target} `) ? current : `${target} ${current.slice(hit[0].length + 1)}`;
}

/** 画幅比例 → 像素宽高（按 1024 基准边） */
export function parseRatio(aspect: string): { width: number; height: number } {
  const text = String(aspect || '16:9');
  const match = text.match(/(\d+)\s*[:x×/]\s*(\d+)/);
  if (!match) return { width: 1024, height: 576 };
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { width: 1024, height: 576 };
  const base = 1024;
  const long = Math.max(w, h);
  const scale = base / long;
  const round = (n: number): number => Math.max(64, Math.round((n * scale) / 8) * 8);
  return { width: round(w), height: round(h) };
}
