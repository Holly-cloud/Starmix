/**
 * 分镜画布绑定：只记“哪些画布是分镜画布、对应哪一集哪一套”。
 *
 * 普通画布不登记；首页以画布文档列表为全集，有绑定的归分镜画布。
 * 存画布窗口自己的 localStorage，与画布文档同源。
 */

export interface StoryboardBinding {
  canvasId: string;
  episodeId: string;
  setId: string;
  durationTarget: number;
  name: string;
}

const BINDINGS_KEY = 'starmix.canvasBindings.v2';

function isBinding(value: unknown): value is StoryboardBinding {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item['canvasId'] === 'string' && Boolean(item['canvasId'])
    && typeof item['episodeId'] === 'string' && Boolean(item['episodeId'])
    && typeof item['setId'] === 'string'
    && typeof item['durationTarget'] === 'number' && Number.isFinite(item['durationTarget'])
    && typeof item['name'] === 'string';
}

export function readBindings(): StoryboardBinding[] {
  const raw = window.localStorage.getItem(BINDINGS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isBinding) : [];
  } catch {
    return [];
  }
}

function writeBindings(list: StoryboardBinding[]): void {
  window.localStorage.setItem(BINDINGS_KEY, JSON.stringify(list));
}

export function findBinding(canvasId: string): StoryboardBinding | null {
  return readBindings().find((item) => item.canvasId === canvasId) ?? null;
}

export function findBindingByTarget(episodeId: string, setId: string): StoryboardBinding | null {
  return readBindings().find((item) => item.episodeId === episodeId && item.setId === setId) ?? null;
}

/** 同一画布或同一集套只留一条，避免旧绑定把同一份画布指向两个落点。 */
export function upsertBinding(binding: StoryboardBinding): void {
  const next = readBindings().filter((item) => item.canvasId !== binding.canvasId
    && !(item.episodeId === binding.episodeId && item.setId === binding.setId));
  writeBindings([...next, binding]);
}

export function removeBinding(canvasId: string): void {
  writeBindings(readBindings().filter((item) => item.canvasId !== canvasId));
}

/** 画布文档已经删掉时顺手清掉绑定，避免同一个集套反复指向不存在的文档。 */
export function pruneBindings(existingIds: Set<string>): void {
  const list = readBindings();
  const next = list.filter((item) => existingIds.has(item.canvasId));
  if (next.length !== list.length) writeBindings(next);
}

export function clearBindings(): void {
  window.localStorage.removeItem(BINDINGS_KEY);
}
