// 出图要跑几分钟，界面切走再回来不能丢掉「正在生成」。
// 这份状态住在渲染进程模块里，跟组件挂载无关：谁挂载谁订阅，结果回来后再刷新。

import { messageOf } from '../../../renderer/src/lib/errors';
import type { AssetImageMode } from '../contract';

export interface GenerationPhase {
  projectId: string;
  assetId: string;
  versionId: string;
  running: boolean;
  /** 跑完才有；界面读到后退场 */
  outcome: { ok: boolean; message: string } | null;
}

let phase: GenerationPhase | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeGeneration(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGeneration(): GenerationPhase | null {
  return phase;
}

/** 提交一次出图；已经有任务在跑时不再重复提交。 */
export async function startGeneration(input: {
  projectId: string;
  assetId: string;
  versionId: string;
  mode: AssetImageMode;
}): Promise<void> {
  if (phase?.running) return;
  const started: GenerationPhase = {
    projectId: input.projectId,
    assetId: input.assetId,
    versionId: input.versionId,
    running: true,
    outcome: null,
  };
  phase = started;
  emit();
  try {
    const preview = await window.starmix.previewAssetImage(input.versionId, input.mode);
    const result = await window.starmix.generateAssetImage(preview.versionId, preview.mode, preview.fingerprint);
    const notice =
      result.warning ?? (preview.mode === 'four-view' ? '四视图已生成并切分为四张参考图' : '参考图已按项目全局风格生成');
    phase = { ...started, running: false, outcome: { ok: true, message: notice } };
  } catch (cause) {
    phase = { ...started, running: false, outcome: { ok: false, message: messageOf(cause) } };
  }
  emit();
}

/** 结果已经反映到界面上，清掉这条状态。 */
export function clearGeneration(): void {
  if (!phase) return;
  phase = null;
  emit();
}
