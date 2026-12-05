// 出图要跑几分钟，界面切走再回来不能丢掉「正在生成」。
// 这份状态住在渲染进程模块里，跟组件挂载无关：谁挂载谁订阅，结果回来后再刷新。
//
// 允许多个资产同时排队：并发上限复用配置里的 general.concurrency（默认 3，上限 6）。

import { messageOf } from '../../../renderer/src/lib/errors';
import type { AssetImageMode } from '../contract';

export type GenerationStatus = 'queued' | 'running' | 'done' | 'error';

export interface GenerationTask {
  projectId: string;
  assetId: string;
  versionId: string;
  mode: AssetImageMode;
  status: GenerationStatus;
  /** 跑完才有；界面读到后清除 */
  outcome: { ok: boolean; message: string } | null;
}

export interface GenerationBatch {
  projectId: string;
  total: number;
  finished: number;
  failed: number;
  running: boolean;
}

export interface GenerationState {
  tasks: GenerationTask[];
  batch: GenerationBatch | null;
}

export interface GenerationInput {
  projectId: string;
  assetId: string;
  versionId: string;
  mode: AssetImageMode;
}

const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 6;

let state: GenerationState = { tasks: [], batch: null };
const listeners = new Set<() => void>();
/** 本批包含哪些资产：只统计批量，不把并行的手动出图算进去 */
let batchAssets = new Set<string>();
let limit: number | null = null;
let pumping = false;

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeGeneration(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGeneration(): GenerationState {
  return state;
}

function taskOf(assetId: string): GenerationTask | undefined {
  return state.tasks.find((task) => task.assetId === assetId);
}

function patchTask(assetId: string, patch: Partial<GenerationTask>): void {
  state = {
    ...state,
    tasks: state.tasks.map((task) => (task.assetId === assetId ? { ...task, ...patch } : task)),
  };
}

async function concurrencyLimit(): Promise<number> {
  if (limit !== null) return limit;
  try {
    const config = await window.starmix.getConfig();
    const raw = config.general.concurrency;
    limit = Number.isFinite(raw)
      ? Math.min(MAX_CONCURRENCY, Math.max(1, Math.round(raw)))
      : DEFAULT_CONCURRENCY;
  } catch {
    limit = DEFAULT_CONCURRENCY;
  }
  return limit;
}

async function runTask(task: GenerationTask): Promise<void> {
  let outcome: { ok: boolean; message: string };
  try {
    // 预览在真正开跑时再做：排队期间用户改过资产，也能拿到最新指纹。
    const preview = await window.starmix.previewAssetImage(task.versionId, task.mode);
    const result = await window.starmix.generateAssetImage(preview.versionId, preview.mode, preview.fingerprint);
    outcome = {
      ok: true,
      message: result.warning ?? (preview.mode === 'four-view' ? '四视图已生成' : '参考图已按项目全局风格生成'),
    };
  } catch (cause) {
    outcome = { ok: false, message: messageOf(cause) };
  }
  patchTask(task.assetId, { status: outcome.ok ? 'done' : 'error', outcome });
  const batch = state.batch;
  if (batch && batchAssets.has(task.assetId)) {
    const finished = batch.finished + 1;
    const failed = batch.failed + (outcome.ok ? 0 : 1);
    state = {
      ...state,
      batch: { ...batch, finished, failed, running: finished < batch.total },
    };
    if (finished >= batch.total) batchAssets = new Set();
  }
  emit();
  void pump();
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    const max = await concurrencyLimit();
    for (;;) {
      const running = state.tasks.filter((task) => task.status === 'running').length;
      if (running >= max) break;
      const next = state.tasks.find((task) => task.status === 'queued');
      if (!next) break;
      patchTask(next.assetId, { status: 'running' });
      emit();
      void runTask({ ...next, status: 'running' });
    }
  } finally {
    pumping = false;
  }
}

/** 单个资产出图：已经在队列里就不重复提交。 */
export function startGeneration(input: GenerationInput): void {
  if (taskOf(input.assetId)) return;
  state = {
    ...state,
    tasks: [...state.tasks, { ...input, status: 'queued', outcome: null }],
  };
  emit();
  void pump();
}

/** 批量出图：只统计本批任务的完成与失败，返回真正入队的数量。 */
export function startBatch(inputs: GenerationInput[]): number {
  if (state.batch?.running) return 0;
  const fresh = inputs.filter((input) => !taskOf(input.assetId));
  if (fresh.length === 0) return 0;
  batchAssets = new Set(fresh.map((input) => input.assetId));
  state = {
    tasks: [...state.tasks, ...fresh.map((input) => ({ ...input, status: 'queued' as const, outcome: null }))],
    batch: { projectId: fresh[0].projectId, total: fresh.length, finished: 0, failed: 0, running: true },
  };
  emit();
  void pump();
  return fresh.length;
}

/** 界面已经处理过结果，把这条任务从状态里移除。 */
export function clearGenerationTask(assetId: string): void {
  const rest = state.tasks.filter(
    (task) => task.assetId !== assetId || (task.status !== 'done' && task.status !== 'error'),
  );
  if (rest.length === state.tasks.length) return;
  state = { ...state, tasks: rest };
  emit();
}

export function clearBatch(): void {
  if (!state.batch || state.batch.running) return;
  state = { ...state, batch: null };
  emit();
}
