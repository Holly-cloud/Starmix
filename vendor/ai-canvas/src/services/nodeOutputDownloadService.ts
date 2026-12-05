/**
 * 节点产物下载：工具栏、右键菜单与画布笔记共用同一次保存任务。
 * 只做内容解析与进度状态，真正的文件写入仍走 fileService（宿主里由主进程落盘）。
 */
import { useAppStore } from '../store/useAppStore';
import type { BaseNodeData } from '../types';
import { saveNodeOutputToFile } from './fileService';

interface ResolvedOutput {
  nodeType: string;
  fileName?: string;
  filePath?: string;
  mediaUrl?: string;
  textOutput?: string;
}

interface ActiveDownload {
  controller: AbortController;
  fileName: string;
  lastProgressAt: number;
}

let active: ActiveDownload | null = null;

const IMAGE_TYPES = new Set(['ai-image', 'source-image', 'ai-panorama', 'ai-storyboard', 'ai-animation']);
const VIDEO_TYPES = new Set(['ai-video', 'source-video']);
const AUDIO_TYPES = new Set(['ai-audio', 'source-audio']);
const TEXT_TYPES = new Set(['ai-text', 'source-text', 'comment', 'ai-markdown']);

function nodeData(nodeId: string): BaseNodeData | undefined {
  return useAppStore.getState().nodes.find((node) => node.id === nodeId)?.data;
}

/** 把节点数据收敛成 fileService 能识别的产物；没有可保存内容时返回 null。 */
function resolveOutput(data: BaseNodeData | undefined): ResolvedOutput | null {
  if (!data) return null;
  if (data.type === 'canvas-note') {
    if (data.note?.kind === 'image' && (data.imageUrl || data.filePath)) {
      return { nodeType: 'ai-image', fileName: data.label, filePath: data.filePath, mediaUrl: data.imageUrl };
    }
    if (data.note?.kind === 'text' && data.note.text?.trim()) {
      return { nodeType: 'ai-text', fileName: data.label, textOutput: data.note.text };
    }
    return null;
  }
  if (IMAGE_TYPES.has(data.type)) {
    if (!data.filePath && !data.imageUrl) return null;
    return { nodeType: data.type, fileName: data.fileName || data.label, filePath: data.filePath, mediaUrl: data.imageUrl };
  }
  if (VIDEO_TYPES.has(data.type)) {
    if (!data.filePath && !data.videoUrl) return null;
    return { nodeType: data.type, fileName: data.fileName || data.label, filePath: data.filePath, mediaUrl: data.videoUrl };
  }
  if (AUDIO_TYPES.has(data.type)) {
    if (!data.filePath && !data.audioUrl) return null;
    return { nodeType: data.type, fileName: data.fileName || data.label, filePath: data.filePath, mediaUrl: data.audioUrl };
  }
  if (TEXT_TYPES.has(data.type)) {
    if (!data.output?.trim()) return null;
    return { nodeType: data.type, fileName: data.fileName || data.label, textOutput: data.output };
  }
  return null;
}

/** 按钮与菜单项据此决定是否露出下载入口。 */
export function canDownloadNode(nodeId: string): boolean {
  return resolveOutput(nodeData(nodeId)) !== null;
}

export async function startNodeOutputDownload(nodeId: string): Promise<void> {
  if (active) return;
  const output = resolveOutput(nodeData(nodeId));
  const store = useAppStore.getState();
  if (!output) {
    store.showToast('该节点没有可下载的内容', 'error');
    return;
  }

  const runtime: ActiveDownload = {
    controller: new AbortController(),
    fileName: (output.fileName || '节点文件').split(/[/\\]/).pop() || '节点文件',
    lastProgressAt: 0,
  };
  active = runtime;
  try {
    const result = await saveNodeOutputToFile({
      ...output,
      fileName: output.fileName,
      signal: runtime.controller.signal,
      onProgress: (progress) => {
        if (active !== runtime || runtime.controller.signal.aborted) return;
        const now = Date.now();
        // 下载进度可能一秒几十次；只在进入保存阶段、或距上次刷新超过 100ms 时写 Store。
        if (progress.transferredBytes === 0 || progress.phase === 'saving'
          || now - runtime.lastProgressAt >= 100) {
          runtime.lastProgressAt = now;
          useAppStore.getState().setNodeOutputDownload({ ...progress, fileName: runtime.fileName });
        }
      },
    });
    if (result && !runtime.controller.signal.aborted) {
      useAppStore.getState().showToast('文件已保存');
    }
  } catch {
    if (!runtime.controller.signal.aborted) useAppStore.getState().showToast('文件保存失败');
  } finally {
    if (active === runtime) {
      active = null;
      useAppStore.getState().setNodeOutputDownload(null);
    }
  }
}

/** 只取消传输；已经进入写盘阶段时不允许中断。 */
export function cancelNodeOutputDownload(): void {
  if (!active) return;
  if (useAppStore.getState().nodeOutputDownload?.phase === 'saving') return;
  active.controller.abort();
  useAppStore.getState().setNodeOutputDownload(null);
}
