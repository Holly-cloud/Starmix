// 素材位：一个工作流能接多少张图、多少段参考视频、多少段参考音频。
//
// 为什么要单独一层：
//   图片在 ComfyUI 里是 LoadImage，视频是 LoadVideo 再拆成帧+音轨（GetVideoComponents），
//   音频是 LoadAudio。三种接法完全不同，但界面上是同一件事——「这个工作流能喂几种素材」。
//   上限由模型定（MiniMax H3：9 图 / 3 视频 / 3 音频），超过的部分模型根本不看，
//   所以宁可提前说清楚，也不要填进去让它静默生效不了。
//
// 这里的判定都基于「从消费方往回找加载节点」：连线可以过一手
// （H3 ← GetVideoComponents ← LoadVideo），找到真正写文件名的那颗才算是素材位。

import type { ApiWorkflow } from './comfyui-workflow';

export type MaterialKind = 'image' | 'video' | 'audio';

/** 模型能吃的素材上限；工作流留得再多也只按这个数生效 */
export const MATERIAL_LIMIT: Record<MaterialKind, number> = { image: 9, video: 3, audio: 3 };

export const MATERIAL_LABEL: Record<MaterialKind, string> = { image: '图片', video: '视频', audio: '音频' };

/** 一个可接素材的位置 */
export interface MaterialSlot {
  kind: MaterialKind;
  /** 素材接进哪个节点，如 H3 */
  consumerId: string;
  /**
   * 该节点上所有接收这份素材的输入。
   * 视频会同时出现在 `ref_videos.ref_video_0`（帧）与
   * `ref_video_audios.ref_video_audio_0`（音轨）两个输入上，摘的时候要一起摘。
   */
  consumerFields: string[];
  /** 文件名写在哪个节点上（真正要替换的那颗） */
  loaderId: string;
  loaderField: string;
  /** 现在的文件名；空字符串表示这个位置空着 */
  file: string;
}

/** 加载节点 → 素材种类；不是素材加载节点返回 null */
function kindOfLoader(classType: string): MaterialKind | null {
  if (/^LoadImage/.test(classType)) return 'image';
  if (/^LoadVideo/.test(classType)) return 'video';
  if (/^LoadAudio/.test(classType)) return 'audio';
  return null;
}

/** 加载节点里写文件名的字段 */
function fileFieldOf(kind: MaterialKind): string {
  return kind === 'video' ? 'file' : kind === 'image' ? 'image' : 'audio';
}

function isLink(value: unknown): value is [string, number] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
}

/**
 * 从消费方的某个输入往回走到加载节点。
 * 中途允许过一手（GetVideoComponents 这种拆解节点），最多走 6 层，防环。
 */
function traceLoader(api: ApiWorkflow, startId: string): { id: string; kind: MaterialKind } | null {
  let current = startId;
  for (let depth = 0; depth < 6; depth += 1) {
    const node = api[current];
    if (!node) return null;
    const kind = kindOfLoader(node.class_type);
    if (kind) return { id: current, kind };
    const links = Object.values(node.inputs ?? {}).filter(isLink);
    // 只有唯一上游才敢继续往上找；多个上游说明这不是纯粹的素材链
    if (links.length !== 1) return null;
    current = links[0][0];
  }
  return null;
}

/**
 * 列出工作流里所有素材位。
 *
 * 判定的关键在「末端」：一颗 LoadVideo 会先喂给 GetVideoComponents，再由它喂给 H3。
 * `GetVideoComponents.video` 那条是链内连线，不是素材位——真正的素材位是 H3 上的
 * `ref_videos.ref_video_N` 与 `ref_video_audios.ref_video_audio_N`。
 * 所以先把「自己又出现在别的输入来源里」的节点筛掉，剩下的才算消费方。
 */
export function collectMaterialSlots(api: ApiWorkflow): MaterialSlot[] {
  type Entry = {
    loaderId: string;
    kind: MaterialKind;
    loaderField: string;
    file: string;
    consumerId: string;
    field: string;
    srcId: string;
  };

  const entries: Entry[] = [];
  for (const [consumerId, node] of Object.entries(api)) {
    for (const [field, value] of Object.entries(node.inputs ?? {})) {
      if (!isLink(value)) continue;
      const traced = traceLoader(api, value[0]);
      if (!traced) continue;
      const loader = api[traced.id];
      const loaderField = fileFieldOf(traced.kind);
      if (!(loaderField in (loader.inputs ?? {}))) continue;
      const rawValue = loader.inputs[loaderField];
      entries.push({
        loaderId: traced.id,
        kind: traced.kind,
        loaderField,
        file: typeof rawValue === 'string' ? rawValue : '',
        consumerId,
        field,
        srcId: String(value[0]),
      });
    }
  }

  const byLoader = new Map<string, Entry[]>();
  for (const entry of entries) byLoader.set(entry.loaderId, [...(byLoader.get(entry.loaderId) ?? []), entry]);

  const slots: MaterialSlot[] = [];
  for (const [loaderId, group] of byLoader) {
    const passThrough = new Set(group.map((entry) => entry.srcId));
    const terminal = group.filter((entry) => !passThrough.has(entry.consumerId));
    if (!terminal.length) continue;

    const byConsumer = new Map<string, string[]>();
    for (const entry of terminal) byConsumer.set(entry.consumerId, [...(byConsumer.get(entry.consumerId) ?? []), entry.field]);
    const sample = terminal[0];
    for (const [consumerId, consumerFields] of byConsumer) {
      slots.push({ kind: sample.kind, consumerId, consumerFields, loaderId, loaderField: sample.loaderField, file: sample.file });
    }
  }

  return slots;
}

/** 各类素材各有几个位置、按上限能用几个 */
export function summarizeMaterials(slots: MaterialSlot[]): Array<{ kind: MaterialKind; declared: number; usable: number; limit: number }> {
  return (['image', 'video', 'audio'] as MaterialKind[]).map((kind) => {
    const declared = slots.filter((slot) => slot.kind === kind).length;
    return { kind, declared, usable: Math.min(declared, MATERIAL_LIMIT[kind]), limit: MATERIAL_LIMIT[kind] };
  });
}

/** 把某个素材位从工作流里摘掉：删掉消费方那几条输入（视频会连音轨一起删） */
export function dropMaterialSlot(api: ApiWorkflow, slot: MaterialSlot): void {
  const consumer = api[slot.consumerId];
  if (!consumer) return;
  for (const field of slot.consumerFields) delete consumer.inputs[field];
}

/**
 * 工作流的输出节点（没有任何节点在用它的结果）。
 *
 * 一定要在摘素材位**之前**取：摘掉连线后，被摘的那条链自己也会变成「没人引用」，
 * 再拿它当根去剪枝，整条孤岛就会活下来。
 */
export function outputRoots(api: ApiWorkflow): string[] {
  const referenced = new Set<string>();
  for (const node of Object.values(api)) {
    for (const value of Object.values(node.inputs ?? {})) if (isLink(value)) referenced.add(value[0]);
  }
  return Object.keys(api).filter((id) => !referenced.has(id));
}

/**
 * 删掉从输出节点走不到的节点。
 *
 * 摘掉素材位之后，它上游的 LoadImage / LoadVideo / GetVideoComponents 会变成孤岛。
 * 留着它们，ComfyUI 仍会校验这些节点（例如 LoadImage 指向不存在的文件），
 * 于是整份工作流被拒——所以摘完必须剪一次枝。
 *
 * @param roots 输出节点；不传就现算（只在没有先摘东西的情况下安全）
 * @returns 被删掉的节点 id
 */
export function pruneUnreachable(api: ApiWorkflow, roots?: string[]): string[] {
  const outputs = roots ?? outputRoots(api);
  // 找不到输出节点（例如成环）就不敢剪，宁可原样交出去
  if (!outputs.length) return [];

  const keep = new Set<string>();
  const walk = (id: string): void => {
    if (keep.has(id) || !api[id]) return;
    keep.add(id);
    for (const value of Object.values(api[id].inputs ?? {})) if (isLink(value)) walk(value[0]);
  };
  outputs.forEach(walk);

  const removed = Object.keys(api).filter((id) => !keep.has(id));
  for (const id of removed) delete api[id];
  return removed;
}
