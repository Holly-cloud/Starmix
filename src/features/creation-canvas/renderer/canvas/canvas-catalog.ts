/**
 * 画布首页的宿主桥：宿主侧的「目标清单」怎么和画布窗口里的文档对上号。
 *
 * 宿主不知道画布文档存在哪（画布侧 IndexedDB），画布侧不知道宿主有哪些项目与集（宿主 SQLite）。
 * 两边靠两样东西会合：
 *   1. 映射键 —— localStorage 里 `starmix.canvasProject.<projectId>` / `starmix.canvasEpisode.<episodeId>.<setId>`
 *      记着这份画布对应哪个落点，值是画布文档 id；
 *   2. 目标清单 —— 宿主列出所有落点（项目、集、套），画布侧据此判断某个落点还没建过画布。
 *
 * 这里不复用宿主的运行时实现：画布是独立构建，宿主能力只经 ../host/access 取得。
 */

import { starmixCanvasApi } from '../host/access';

export interface StarmixCanvasTarget {
  kind: 'project' | 'episode';
  projectId: string;
  projectName: string;
  episodeId: string | null;
  episodeSeq: number | null;
  episodeTitle: string | null;
  setId: string | null;
  setLabel: string | null;
  durationTarget: number | null;
}

export interface StarmixTargetApi {
  listTargets?: () => Promise<{ targets: StarmixCanvasTarget[] }>;
}

export interface StarmixCanvasSummary {
  /** 画布文档 id；映射键的值 */
  id: string;
  name: string;
  updatedAt: number;
  /** 缩略图 data URL */
  snapshot?: string;
}

function host(): StarmixTargetApi | undefined {
  return starmixCanvasApi();
}

/** 映射键：全局画布按项目，集绑定画布按集 + 套。两处必须一致，否则同一份画布会被当成两份。 */
export function canvasMappingKey(target: { projectId: string; episodeId: string | null; setId: string | null }): string {
  return target.episodeId
    ? `starmix.canvasEpisode.${target.episodeId}.${target.setId || 'default'}`
    : `starmix.canvasProject.${target.projectId}`;
}

/** 列出本窗口已建立映射的落点：只列映射键能对上画布文档的，其余是历史残留。 */
export function mappedCanvasIds(): Map<string, string> {
  const mapped = new Map<string, string>();
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key || !key.startsWith('starmix.canvas')) continue;
    const canvasId = window.localStorage.getItem(key);
    if (canvasId) mapped.set(key, canvasId);
  }
  return mapped;
}

/** 把宿主目标与画布文档合成首页要列的条目 */
export interface StarmixCanvasEntry {
  key: string;
  target: StarmixCanvasTarget;
  /** 已有画布文档时的摘要；还没建过则为 null */
  canvas: StarmixCanvasSummary | null;
}

export async function loadCanvasEntries(): Promise<StarmixCanvasEntry[]> {
  const api = host();
  const targets = api?.listTargets ? (await api.listTargets()).targets : [];
  const { listCanvasSummaries } = await import('./canvas-summaries');
  const summaries = await listCanvasSummaries();
  const byId = new Map(summaries.map((item) => [item.id, item]));
  const mapped = mappedCanvasIds();

  return targets.map((target) => {
    const key = canvasMappingKey(target);
    const canvasId = mapped.get(key);
    return { key, target, canvas: canvasId ? byId.get(canvasId) ?? null : null };
  });
}
