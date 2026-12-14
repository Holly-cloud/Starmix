import type { CreationCanvasTarget, CreationCanvasTargetList } from '../../contract';
import { starmixCanvasApi } from '../host/access';
import { pruneBindings, readBindings, type StoryboardBinding } from './canvas-bindings';
import { listCanvasSummaries } from './canvas-summaries';

/**
 * 画布首页的宿主桥：画布文档在画布窗口自己的 IndexedDB，集套信息在宿主 SQLite。
 *
 * 首页以画布文档列表为全集；localStorage 里的分镜绑定只负责认出“这张卡是分镜画布、
 * 对应哪一集哪一套”。普通画布不登记，因此不再需要“落点 → 画布”的映射键。
 */

export interface StarmixCanvasSummary {
  /** 画布文档 id */
  id: string;
  name: string;
  updatedAt: number;
  /** 缩略图 data URL */
  snapshot?: string;
}

interface StarmixTargetApi {
  listTargets?: () => Promise<CreationCanvasTargetList>;
}

function host(): StarmixTargetApi | undefined {
  return starmixCanvasApi();
}

/** 画布短名：分镜画布用「第 3 集 · 30 秒 · 第 1 套」。 */
export function canvasTitleOf(target: CreationCanvasTarget): string {
  return [
    `第 ${target.episodeSeq ?? '?'} 集`,
    target.durationTarget ? `${target.durationTarget} 秒` : '',
    target.setLabel || '分镜',
  ].filter(Boolean).join(' · ');
}

/** 画布副行：分镜画布补集标题。 */
export function canvasDetailOf(target: CreationCanvasTarget): string {
  return target.episodeTitle || '';
}

/** 新建分镜画布时用的名字，与首页短名保持一致。 */
export function canvasDocumentNameOf(target: CreationCanvasTarget): string {
  return canvasTitleOf(target);
}

/** 新建普通画布时的默认名：画布 1、画布 2……；已被占用的序号跳过。 */
export function nextCanvasName(names: readonly string[]): string {
  let max = 0;
  for (const name of names) {
    const match = /^画布(?:\s+(\d+))?$/.exec(name.trim());
    if (!match) continue;
    max = Math.max(max, Number(match[1] ?? 1));
  }
  return `画布 ${max + 1}`;
}

/** 把宿主目标与画布文档合成首页要列的条目 */
export type StarmixCanvasKind = 'canvas' | 'storyboard';

export interface StarmixCanvasEntry {
  canvasId: string;
  kind: StarmixCanvasKind;
  summary: StarmixCanvasSummary;
  /** 分镜画布的集套绑定；普通画布为 null */
  binding: StoryboardBinding | null;
  /** 绑定还能在宿主里找到对应集套时的实时信息，用来刷新标题 */
  target: CreationCanvasTarget | null;
}

export async function loadCanvasEntries(): Promise<StarmixCanvasEntry[]> {
  const api = host();
  const targets = api?.listTargets ? (await api.listTargets()).targets : [];
  const summaries = await listCanvasSummaries();
  const existing = new Set(summaries.map((summary) => summary.id));
  pruneBindings(existing);

  const bindings = new Map(readBindings().map((binding) => [binding.canvasId, binding]));
  const targetByKey = new Map(targets.map((target) => [`${target.episodeId}::${target.setId ?? ''}`, target]));

  return summaries.map((summary) => {
    const binding = bindings.get(summary.id) ?? null;
    const target = binding
      ? targetByKey.get(`${binding.episodeId}::${binding.setId}`) ?? null
      : null;
    return {
      canvasId: summary.id,
      kind: binding ? 'storyboard' : 'canvas',
      summary,
      binding,
      target,
    };
  });
}
