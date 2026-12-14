import { useAppStore } from '@canvas/store/useAppStore';
import { collectConnectedReferenceMedia } from '@canvas/services/ai/connectedReferenceMedia';
import type { BaseNodeData, NodeType } from '@canvas/types';
import type { GenerationResult } from '@canvas/services/generationService';
import { resolveMentionImageReferences } from '../canvas/mention-references';
import { starmixCanvasApi } from './access';

interface HostMediaResult {
  filePath: string;
  fileUrl: string;
  providerName: string;
  width?: number;
  height?: number;
  durationMs?: number;
}

interface HostApi {
  generateImage(input: {
    projectId: string;
    nodeId: string;
    requestId: string;
    prompt: string;
    providerId?: string | null;
    aspectRatio?: string;
    imageSize?: string;
    referenceUrls?: string[];
  }): Promise<HostMediaResult>;
  generateVideo(input: {
    projectId: string;
    nodeId: string;
    requestId: string;
    prompt: string;
    providerId?: string | null;
    aspectRatio?: string;
    resolution?: string;
    durationSeconds?: number;
    referenceUrls?: string[];
    firstFrameUrl?: string | null;
    lastFrameUrl?: string | null;
    skipStyle?: boolean;
  }): Promise<HostMediaResult>;
  cancelGeneration(requestId: string): Promise<void>;
}

function host(): HostApi | undefined {
  return starmixCanvasApi();
}

export function hasStarmixCanvasBridge(): boolean {
  return Boolean(host());
}

/** 主进程的错误经 IPC 会被包一层 "Error invoking remote method '…': Error: …"，界面上只留真正那句话。 */
export function readableError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim();
}

/** 宿主结果写回节点；正常生成与重开接回共用同一套字段。 */
export function hostMediaResultPatch(
  data: BaseNodeData,
  result: HostMediaResult,
): Partial<BaseNodeData> {
  const mediaVersion = Date.now();
  if (data.type === 'ai-image') {
    return {
      imageUrl: result.fileUrl,
      thumbnailUrl: result.fileUrl,
      sourceUrl: result.fileUrl,
      filePath: result.filePath,
      output: result.fileUrl,
      status: 'success',
      imageWidth: result.width,
      imageHeight: result.height,
      mediaVersion,
    };
  }
  return {
    videoUrl: result.fileUrl,
    thumbnailUrl: result.fileUrl,
    sourceUrl: result.fileUrl,
    filePath: result.filePath,
    output: result.fileUrl,
    status: 'success',
    videoWidth: result.width,
    videoHeight: result.height,
    videoDuration: result.durationMs ? result.durationMs / 1000 : data.seedanceDuration,
    mediaVersion,
  };
}

export async function executeStarmixGeneration(input: {
  nodeId: string;
  data: BaseNodeData;
  overridePrompt?: string;
  update: (nodeId: string, patch: Partial<BaseNodeData>) => void;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  signal?: AbortSignal;
}): Promise<GenerationResult> {
  const api = host();
  if (!api) return { success: false, message: '当前环境没有 Starmix 生成桥' };

  const prompt = (input.overridePrompt ?? input.data.prompt ?? '').trim();
  if (!prompt) {
    input.notify('请输入提示词', 'error');
    return { success: false, message: '请输入提示词' };
  }

  const state = useAppStore.getState();
  const projectId = state.currentProjectId;
  if (!projectId) return { success: false, message: '项目未加载' };

  const requestId = `ai-canvas-${crypto.randomUUID()}`;
  const abort = (): void => {
    void api.cancelGeneration(requestId).catch(() => undefined);
  };
  input.signal?.addEventListener('abort', abort, { once: true });

  const providerId = typeof (input.data as unknown as { providerId?: unknown }).providerId === 'string'
    ? (input.data as unknown as { providerId: string }).providerId
    : null;

  // @ 提及与连线都算引用：提及先占 {image N} 编号，连线补齐其余参考图。
  const mentioned = resolveMentionImageReferences(prompt);
  const connectedImageUrls = collectConnectedReferenceMedia(input.nodeId).references
    .filter((reference) => reference.kind === 'image')
    .map((reference) => reference.url)
    .filter((url) => /^(starmix-media:|file:)/i.test(url));
  const imageReferenceUrls = [...new Set([
    ...mentioned.images.map((image) => image.url),
    ...connectedImageUrls,
  ])];
  const generationPrompt = mentioned.prompt;
  const manualVideoRefs = input.data.type === 'ai-video'
    ? ((input.data as unknown as { videoReferences?: Array<{ url?: string; role?: string }> }).videoReferences ?? [])
    : [];
  const frameUrl = (role: string): string | null => {
    const hit = manualVideoRefs.find((item) => item.role === role && typeof item.url === 'string' && item.url.trim());
    return hit?.url ?? null;
  };
  const manualReferenceUrls = manualVideoRefs
    .filter((item) => item.role === 'reference' && typeof item.url === 'string' && item.url.trim())
    .map((item) => item.url as string);

  state.updateNodeDataTransient(input.nodeId, {
    status: 'loading',
    error: undefined,
    generationStartedAt: Date.now(),
    starmixRequestId: requestId,
  });

  try {
    const result = input.data.type === 'ai-image'
      ? await api.generateImage({
          projectId,
          nodeId: input.nodeId,
          requestId,
          prompt: generationPrompt,
          providerId,
          aspectRatio: input.data.aspectRatio,
          imageSize: input.data.imageSize,
          referenceUrls: imageReferenceUrls,
        })
      : await api.generateVideo({
          projectId,
          nodeId: input.nodeId,
          requestId,
          prompt: generationPrompt,
          providerId,
          // 参数面板写的是 seedanceRatio；节点自带的 aspectRatio 只在没选过时兜底。
          aspectRatio: input.data.seedanceRatio ?? input.data.aspectRatio,
          resolution: input.data.seedanceResolution
            ?? (input.data.videoResolution ? String(input.data.videoResolution) : undefined),
          durationSeconds: input.data.seedanceDuration,
          referenceUrls: [...new Set([
            ...mentioned.images.map((image) => image.url),
            ...(manualReferenceUrls.length ? manualReferenceUrls : connectedImageUrls),
          ])],
          firstFrameUrl: frameUrl('first_frame'),
          lastFrameUrl: frameUrl('last_frame'),
          // 分镜铺进来的段，提示词里已经带项目画风，主进程别再叠一次
          skipStyle: (input.data as unknown as { starmix?: { source?: string } }).starmix?.source === 'shots',
        });

    input.update(input.nodeId, hostMediaResultPatch(input.data, result));
    input.notify('生成完成', 'success');
    // 输出历史沿用上游记录表，画布里的「输出历史」面板才能回看这次结果。
    void state.recordOutputHistory(input.nodeId, {
      nodeId: input.nodeId,
      nodeLabel: input.data.label || '',
      timestamp: Date.now(),
      prompt: generationPrompt,
      output: result.fileUrl,
      nodeType: input.data.type as NodeType,
      model: result.providerName,
      provider: providerId ?? '',
      status: 'success',
      mediaUrl: result.fileUrl,
      filePath: result.filePath,
      params: input.data.type === 'ai-image'
        ? { aspectRatio: input.data.aspectRatio, imageSize: input.data.imageSize }
        : {
            aspectRatio: input.data.seedanceRatio ?? input.data.aspectRatio,
            resolution: input.data.seedanceResolution ?? input.data.videoResolution,
            durationSeconds: input.data.seedanceDuration,
          },
    }).catch(() => undefined);
    return { success: true };
  } catch (error) {
    if (input.signal?.aborted) {
      input.update(input.nodeId, { status: 'idle', error: undefined });
      return { success: false, message: '任务已取消' };
    }
    const message = readableError(error);
    input.update(input.nodeId, { status: 'error', error: message });
    input.notify(message, 'error');
    return { success: false, message };
  } finally {
    input.signal?.removeEventListener('abort', abort);
  }
}
