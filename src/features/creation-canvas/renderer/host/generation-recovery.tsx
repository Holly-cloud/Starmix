// 画布重开后的生成收尾：
//   主进程还活着 → 接回原任务，结果照常写回节点；
//   主进程也重启过 → 不再让节点永远转圈，改成明确的中断错误，并保留任务号与日志入口。
// 这里只处理宿主桥的图片 / 视频节点；其他生成类型仍由画布自己的账本恢复。

import { useEffect } from 'react';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData, NodeType } from '@canvas/types';
import { starmixCanvasApi } from './access';
import { hostMediaResultPatch, readableError } from './generation-bridge';

const attachedRequests = new Set<string>();
let recoveredKey = '';

function projectKey(): string {
  const state = useAppStore.getState();
  return `${state.currentProjectId ?? ''}|${state.projectExecutionContext?.runtimeEpoch ?? ''}`;
}

function isHostGenerationLoading(data: BaseNodeData): boolean {
  return (data.type === 'ai-image' || data.type === 'ai-video') && data.status === 'loading';
}

function liveNode(nodeId: string, requestId: string | undefined): { data: BaseNodeData; type: NodeType } | null {
  const state = useAppStore.getState();
  const node = state.nodes.find((item) => item.id === nodeId);
  if (!node || !isHostGenerationLoading(node.data)) return null;
  if ((node.data.starmixRequestId ?? '') !== (requestId ?? '')) return null;
  return { data: node.data, type: node.data.type };
}

function markInterrupted(nodeId: string, requestId: string | undefined, message: string): void {
  const node = liveNode(nodeId, requestId);
  if (!node) return;
  useAppStore.getState().updateNodeDataTransient(nodeId, {
    status: 'error',
    error: message,
    generationStartedAt: undefined,
    mediaTaskState: undefined,
    mediaTaskStage: undefined,
    videoTaskState: undefined,
  });
}

function markCancelled(nodeId: string, requestId: string): void {
  const node = liveNode(nodeId, requestId);
  if (!node) return;
  useAppStore.getState().updateNodeDataTransient(nodeId, {
    status: 'idle',
    error: undefined,
    generationStartedAt: undefined,
    mediaTaskState: undefined,
    mediaTaskStage: undefined,
    videoTaskState: undefined,
  });
}

function applyRecoveredResult(nodeId: string, requestId: string, result: Parameters<typeof hostMediaResultPatch>[1]): void {
  const node = liveNode(nodeId, requestId);
  if (!node) return;
  const state = useAppStore.getState();
  const providerId = typeof (node.data as unknown as { providerId?: unknown }).providerId === 'string'
    ? (node.data as unknown as { providerId: string }).providerId
    : '';
  state.updateNodeDataTransient(nodeId, hostMediaResultPatch(node.data, result));
  void state.recordOutputHistory(nodeId, {
    nodeId,
    nodeLabel: node.data.label || '',
    timestamp: Date.now(),
    prompt: node.data.prompt ?? '',
    output: result.fileUrl,
    nodeType: node.type,
    model: result.providerName,
    provider: providerId,
    status: 'success',
    mediaUrl: result.fileUrl,
    filePath: result.filePath,
    params: node.type === 'ai-image'
      ? { aspectRatio: node.data.aspectRatio, imageSize: node.data.imageSize }
      : {
          aspectRatio: node.data.seedanceRatio ?? node.data.aspectRatio,
          resolution: node.data.seedanceResolution ?? node.data.videoResolution,
          durationSeconds: node.data.seedanceDuration,
        },
  }).catch(() => undefined);
  state.showToast('已接回上次生成结果', 'success');
}

async function applyStatus(nodeId: string, requestId: string): Promise<void> {
  const api = starmixCanvasApi();
  if (!api) return;
  const status = await api.generationStatus(requestId);
  if (status.state === 'running') {
    attachRunning(nodeId, requestId);
    return;
  }
  if (status.state === 'done' && status.result) {
    applyRecoveredResult(nodeId, requestId, status.result);
    return;
  }
  if (status.state === 'error') {
    markInterrupted(nodeId, requestId, status.error || '上次生成失败，原因未记录');
    return;
  }
  if (status.state === 'cancelled') {
    markCancelled(nodeId, requestId);
    return;
  }
  markInterrupted(nodeId, requestId, '上次生成被中断：本机没有可接回的任务。先看日志核对平台任务，确认没出片再重新生成');
}

/** 主进程仍在跑：不重复提交，只等原任务结束后把结果写回。 */
function attachRunning(nodeId: string, requestId: string): void {
  if (attachedRequests.has(requestId)) return;
  const api = starmixCanvasApi();
  if (!api) return;
  attachedRequests.add(requestId);
  void api.awaitGeneration(requestId).then((status) => {
    if (status.state === 'done' && status.result) applyRecoveredResult(nodeId, requestId, status.result);
    else if (status.state === 'error') markInterrupted(nodeId, requestId, status.error || '上次生成失败，原因未记录');
    else if (status.state === 'cancelled') markCancelled(nodeId, requestId);
    else markInterrupted(nodeId, requestId, '上次生成被中断：本机没有可接回的任务。先看日志核对平台任务，确认没出片再重新生成');
  }).catch((error: unknown) => {
    markInterrupted(nodeId, requestId, `接回上次生成失败：${readableError(error)}`);
  }).finally(() => {
    attachedRequests.delete(requestId);
  });
}

export async function recoverInterruptedGenerations(): Promise<void> {
  const api = starmixCanvasApi();
  if (!api) return;
  const state = useAppStore.getState();
  if (!state.currentProjectId || state.projectLoadStatus !== 'ready') return;

  const key = projectKey();
  if (recoveredKey === key) return;
  recoveredKey = key;

  const loading = state.nodes.filter((node) => isHostGenerationLoading(node.data));
  for (const node of loading) {
    const requestId = node.data.starmixRequestId;
    if (!requestId) {
      markInterrupted(node.id, undefined, '上次生成被中断：没有任务号可接回。先到平台确认是否已生成，避免重复提交');
      continue;
    }
    await applyStatus(node.id, requestId).catch((error: unknown) => {
      markInterrupted(node.id, requestId, `接回上次生成失败：${readableError(error)}`);
    });
  }
}

export function GenerationRecovery(): null {
  useEffect(() => {
    const run = (): void => {
      void recoverInterruptedGenerations();
    };
    run();
    return useAppStore.subscribe(run);
  }, []);
  return null;
}
