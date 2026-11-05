// 把一份 ComfyUI 工作流翻译成一句人话 + 一份「实际会出什么」的清单。
//
// 为什么要有这一层：
//   用户点开「查看参数」，看到的应该是「这个工作流会出什么样的片子」，
//   而不是 `MiniMaxH3ImageToVideo` 这种 ComfyUI 内部零件名。
//   底层零件（节点、字段）留到第二屏再看，那是给要精调的人用的。
//
// 这一层只做提炼，不做判断：
//   模型是谁、画多少步、出多宽多高、几帧每秒、保存到哪——
//   都从工作流里如实读出来，读不到就不写。

import type { ApiWorkflow } from './comfyui-workflow';
import { fieldLabel, nodeLabel, nodePurpose, samplerLabel } from './comfy-glossary';
import { effectiveValue, effectiveValueByTitle } from './comfy-resolve';

/** 工作流实际会产出什么 */
export interface WorkflowOutcome {
  /** 一句话说明这个工作流干什么 */
  summary: string;
  /** 关键参数：中文名 → 值 */
  facts: Array<{ label: string; value: string }>;
  /** 有开关在管的参数：中文名 → 说明（比如「步数由『开启 Lightning LoRA』决定，现在开着，用 8 步」） */
  switches: Array<{ label: string; note: string }>;
}

/** 把值显示成人话：截断、布尔说人话、小数不拖尾 */
function humanValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '（空）';
  if (typeof value === 'boolean') return value ? '开' : '关';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
  }
  if (typeof value === 'string') {
    // 文件名去掉目录，只留能认出模型的那部分
    const base = value.split(/[\\/]/).pop() ?? value;
    return base.length > 60 ? `${base.slice(0, 60)}…` : base;
  }
  return String(value);
}

/**
 * 在工作流里找一个设置项的值。
 *
 * 两种找法：
 *   1. 字段名对得上（`steps`、`cfg`、`sampler_name`…）——最常见。
 *   2. 字段名对不上，但节点标题对得上（`Int (Steps)` 这种——
 *      MiniMax 工作流的步数就藏在 `PrimitiveInt` 节点的 `value` 里，
 *      字段名只是无意义的 `value`）。
 *
 * 值要穿过连线求值：开关当前走哪一路，实际生效的就是哪一路的数字。
 */
function findSetting(api: ApiWorkflow, fieldPatterns: RegExp[], titlePatterns: RegExp[]): unknown {
  // 先按字段名找
  for (const [nodeId, node] of Object.entries(api)) {
    const inputs = node.inputs ?? {};
    for (const field of Object.keys(inputs)) {
      if (!fieldPatterns.some((pattern) => pattern.test(field))) continue;
      const value = effectiveValue(api, nodeId, field);
      if (value === undefined) continue;
      return value;
    }
  }
  // 再按节点标题找
  return effectiveValueByTitle(api, titlePatterns[0]);
}

/** 这个值是不是连线 */
function isLink(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
}

/**
 * 给人起个工作流的名字。
 *
 * 文件名对用户没意义（`image_firered_image_edit1_1` 谁都看不懂），
 * 所以从工作流里的模型名派生：认得出的模型名 + 这份工作流出什么。
 *
 * 例：`图像编辑 · FireRed-Image-Edit-1.1`
 */
export function workflowDisplayName(
  api: ApiWorkflow,
  kind: 'video' | 'image' | 'unknown',
): string {
  const model = findSetting(
    api,
    [/^unet_name$/i, /^ckpt_name$/i, /^model_name$/i],
    [/主模型|模型文件/i],
  );
  const modelText = typeof model === 'string' ? model : '';
  const short = shortModelName(modelText);
  const kindText = kind === 'video' ? '视频生成' : kind === 'image' ? '图片生成' : '工作流';
  if (!short) return kindText;
  return `${kindText} · ${short}`;
}

/**
 * 把模型文件名收拾成能一眼认出的短名字。
 *
 * 模型文件名往往堆着一串后缀：`FireRed-Image-Edit-1.1-transformer-q4_k_m.gguf`
 * 用户只关心「这是 FireRed-Image-Edit-1.1」，剩下的都是量化与格式标记。
 *
 * 这些后缀能叠着出现（`-transformer-q4_k_m`），所以要反复剥到干净为止。
 */
export function shortModelName(modelText: string): string {
  const base = (modelText.split(/[\\/]/).pop() ?? modelText).trim();
  const noise = [
    /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i,
    /[-_](transformer|diffusers?|pruned|convrot|safetensors)$/i,
    /[-_](q4_k_m|q4_0|q8_0|q6_k|int8|int4|fp16|fp8|bf16)$/i,
    /[-_](lightning|turbo|lora)$/i,
  ];

  let out = base;
  // 每轮剥一层：`-transformer-q4_k_m` 要剥两次才干净
  for (let round = 0; round < 6; round += 1) {
    const before = out;
    for (const pattern of noise) out = out.replace(pattern, '');
    if (out === before) break;
  }
  return out;
}

/**
 * 提炼一份工作流「实际会产出什么」。
 *
 * @param api API 格式的工作流
 * @param kind 工作流类型（视频 / 图像）
 */
export function describeOutcome(api: ApiWorkflow, kind: 'video' | 'image' | 'unknown'): WorkflowOutcome {
  const facts: Array<{ label: string; value: string }> = [];

  const steps = findSetting(api, [/^steps$/i, /^step$/i], [/steps/i, /步数/i]);
  if (steps !== undefined) facts.push({ label: '采样步数', value: humanValue(steps) });
  const cfg = findSetting(api, [/^cfg$/i, /^guidance$/i], [/^cfg$/i, /提示词强度/i]);
  if (cfg !== undefined) facts.push({ label: '提示词强度', value: humanValue(cfg) });

  const sampler = findSetting(api, [/^sampler_name$/i], [/采样器/i]);
  if (sampler !== undefined) {
    facts.push({
      label: '采样器',
      value: typeof sampler === 'string' ? samplerLabel(sampler) : humanValue(sampler),
    });
  }

  const fps = findSetting(api, [/^fps$/i, /^frame_rate$/i], [/帧率/i]);
  if (fps !== undefined) facts.push({ label: '帧率', value: humanValue(fps) });

  const width = findSetting(api, [/^width$/i], [/^宽$/]);
  const height = findSetting(api, [/^height$/i], [/^高$/]);
  if (width !== undefined && height !== undefined) {
    facts.push({ label: '画面尺寸', value: `${humanValue(width)} × ${humanValue(height)}` });
  }

  const megapixels = findSetting(api, [/^megapixels$/i], [/像素量/i]);
  if (megapixels !== undefined) {
    facts.push({ label: '像素量', value: `${humanValue(megapixels)} 百万像素` });
  }

  const aspect = findSetting(api, [/^aspect_ratio$/i], [/画幅|宽高比/i]);
  if (typeof aspect === 'string' && aspect) {
    facts.push({ label: '画幅', value: aspect });
  }

  const model = findSetting(
    api,
    [/^unet_name$/i, /^ckpt_name$/i, /^model_name$/i, /^unet$/i],
    [/主模型|模型文件/i],
  );
  if (model !== undefined) {
    const short = typeof model === 'string' ? shortModelName(model) : humanValue(model);
    facts.push({ label: '用的模型', value: short });
  }

  const prefix = findSetting(api, [/^filename_prefix$/i], [/文件名|前缀/i]);
  if (typeof prefix === 'string' && prefix) {
    // 保存位置要带目录，不能像模型名那样砍掉路径
    facts.push({ label: '保存到', value: prefix });
  }

  // ── 有开关在管的参数 ──
  const switches = describeSwitches(api);

  // ── 一句话总结 ──
  const modelText = typeof model === 'string' ? shortModelName(model) : '';
  const modelName = modelText ? `（${modelText}）` : '';
  const bits: string[] = [];
  if (kind === 'video') bits.push('按提示词生成视频');
  else if (kind === 'image') bits.push('按提示词生成图片');
  else bits.push('按工作流跑一遍');
  if (steps !== undefined) bits.push(`画 ${humanValue(steps)} 步`);
  if (fps !== undefined) bits.push(`${humanValue(fps)} 帧每秒`);
  const summary = `${bits.join('，')}${modelName}`;

  return { summary, facts, switches };
}

/**
 * 找出工作流里「由开关决定」的参数，说清楚现在走的是哪一路。
 *
 * 例子：MiniMax 工作流里，
 *   「采样步数」不是写死的，而是「开了 Lightning LoRA 就 8 步，没开就 20 步」。
 *   界面必须说清这一点，否则用户看到 8 步会以为改哪里都能调成 20。
 */
function describeSwitches(api: ApiWorkflow): Array<{ label: string; note: string }> {
  const out: Array<{ label: string; note: string }> = [];

  for (const [nodeId, node] of Object.entries(api)) {
    if (!/ComfySwitchNode/.test(node.class_type)) continue;

    const switchValue = effectiveValue(api, nodeId, 'switch');
    if (switchValue !== true && switchValue !== false) continue;

    // 这个开关在管哪个下游参数
    const target = findSwitchTarget(api, nodeId);
    if (!target) continue;

    const trueValue = effectiveValue(api, nodeId, 'on_true');
    const falseValue = effectiveValue(api, nodeId, 'on_false');

    // 只有两路都是具体数值的才是「旋钮」。
    // 模型开关那种两路指着模型加载器的，值不是数，讲了也听不懂，跳过。
    if (!isPlainValue(trueValue) || !isPlainValue(falseValue)) continue;

    const current = switchValue ? trueValue : falseValue;
    const other = switchValue ? falseValue : trueValue;

    const switchSource = findBooleanSource(api, nodeId);
    const switchName = switchSource ? switchSource.name : '一个开关';

    out.push({
      label: target,
      note: `由「${switchName}」决定，现在${switchValue ? '开着' : '关着'}，用的是 ${humanValue(current)}；另一路是 ${humanValue(other)}`,
    });
  }

  return out;
}

/** 这个值是不是一个能直接说给人听的简单值 */
function isPlainValue(value: unknown): boolean {
  return typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean';
}

/**
 * 找开关节点的开关值来自哪个布尔节点，并给它起个能看懂的名字。
 *
 * 名字走词典翻译：`Boolean (Enable Lightning LoRA)` → `启用 Lightning LoRA`，
 * 比笼统的「开关」有信息量得多。
 */
function findBooleanSource(
  api: ApiWorkflow,
  switchNodeId: string,
): { name: string } | null {
  const node = api[switchNodeId];
  const raw = (node?.inputs ?? {})['switch'];
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const source = api[raw[0]];
  if (!source) return null;

  return { name: nodeLabel(source.class_type, source._meta?.title) };
}

/** 找这个开关节点的输出最终流进了哪个参数 */
function findSwitchTarget(api: ApiWorkflow, switchNodeId: string): string | null {
  for (const node of Object.values(api)) {
    for (const [field, value] of Object.entries(node.inputs ?? {})) {
      if (!Array.isArray(value) || value.length !== 2) continue;
      if (value[0] !== switchNodeId) continue;
      return fieldLabel(field);
    }
  }
  return null;
}

/**
 * 一个节点的「人话版」：叫什么、干什么、有哪些能调的旋钮。
 */
export interface NodeDigest {
  id: string;
  /** 中文名 */
  label: string;
  /** 干什么 */
  purpose: string;
  /** 能调的旋钮：字段、中文名、当前值 */
  knobs: Array<{ field: string; label: string; value: string }>;
  /** 这个节点上被 Starmix 填参数的位置（中文名） */
  slots: Array<{ field: string; label: string }>;
}

/** 这些字段是用户能调的旋钮 */
function isTunableField(field: string): boolean {
  return (
    field === 'steps' ||
    field === 'cfg' ||
    field === 'guidance' ||
    field === 'denoise' ||
    field === 'denoise_strength' ||
    field === 'sampler_name' ||
    field === 'scheduler' ||
    field === 'seed' ||
    field === 'noise_seed' ||
    field === 'fps' ||
    field === 'shift' ||
    field === 'megapixels' ||
    field === 'width' ||
    field === 'height'
  );
}

/**
 * 把节点翻成人话。
 *
 * @param api API 格式的工作流
 * @param slotLabelOf 某个位置对应的槽位中文名（从槽位分析来）
 */
export function nodeDigests(
  api: ApiWorkflow,
  slotLabelOf: (nodeId: string, field: string) => string | undefined,
): NodeDigest[] {
  const out: NodeDigest[] = [];

  for (const [id, node] of Object.entries(api)) {
    const inputs = node.inputs ?? {};
    const knobs: NodeDigest['knobs'] = [];
    const slots: NodeDigest['slots'] = [];

    for (const [field, value] of Object.entries(inputs)) {
      const slot = slotLabelOf(id, field);
      if (slot) {
        slots.push({ field, label: slot });
        continue;
      }
      if (!isTunableField(field)) continue;
      knobs.push({
        field,
        label: fieldLabel(field),
        value: isLink(value) ? '（接上游）' : humanValue(value),
      });
    }

    out.push({
      id,
      label: nodeLabel(node.class_type, node._meta?.title),
      purpose: nodePurpose(node.class_type),
      knobs,
      slots,
    });
  }

  return out;
}
