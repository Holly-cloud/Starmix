import { collectConnectedReferenceMedia } from '@canvas/services/ai/connectedReferenceMedia';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';
import { resolveMentionImageReferences } from '../canvas/mention-references';

type ReferenceRole = 'reference' | 'first_frame' | 'last_frame';

interface HostPromptReference {
  url: string;
  role: ReferenceRole;
  imageId?: string;
}

interface HostPromptApi {
  transformPrompt(input: {
    providerId?: string | null;
    prompt: string;
    aspectRatio?: string;
    resolution?: string;
    durationSeconds?: number;
    references?: HostPromptReference[];
  }): Promise<string>;
}

function host(): HostPromptApi | undefined {
  return (window as unknown as { starmixCanvas?: HostPromptApi }).starmixCanvas;
}

export function hasStarmixPromptBridge(): boolean {
  return Boolean(host()?.transformPrompt);
}

/**
 * 按视频节点的实际素材组装 H3 转化输入：
 * 手动挑过的参考帧优先，其次才用连线顺序，和生成时的取素材规则保持一致。
 */
export async function transformStarmixPrompt(input: {
  nodeId: string;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  durationSeconds?: number;
}): Promise<string> {
  const api = host();
  if (!api?.transformPrompt) throw new Error('当前环境没有提示词转化桥');

  const state = useAppStore.getState();
  const node = state.nodes.find((item) => item.id === input.nodeId);
  const data = (node?.data ?? {}) as BaseNodeData & {
    providerId?: string;
    videoReferences?: Array<{ url?: string; role?: string; sourceNodeId?: string }>;
  };
  const imageIdOf = (sourceNodeId?: string): string | undefined => {
    if (!sourceNodeId) return undefined;
    const source = state.nodes.find((item) => item.id === sourceNodeId)?.data as
      | (BaseNodeData & { starmix?: { imageId?: string } })
      | undefined;
    return source?.starmix?.imageId;
  };
  const withImageId = (url: string, role: ReferenceRole, sourceNodeId?: string): HostPromptReference => {
    const imageId = imageIdOf(sourceNodeId);
    return imageId ? { url, role, imageId } : { url, role };
  };

  const mentioned = resolveMentionImageReferences(input.prompt);
  const manual = Array.isArray(data.videoReferences) ? data.videoReferences : [];
  const manualRefs = manual
    .filter((item) => typeof item.url === 'string' && item.url.trim())
    .map((item) => withImageId(
      item.url!.trim(),
      item.role === 'first_frame' || item.role === 'last_frame' ? item.role : 'reference',
      item.sourceNodeId,
    ));
  const mentionRefs = mentioned.images.map((image) => withImageId(image.url, 'reference', image.sourceNodeId));
  const fallbackRefs = manualRefs.length
    ? manualRefs
    : collectConnectedReferenceMedia(input.nodeId).references
        .filter((reference) => reference.kind === 'image')
        .map((reference) => withImageId(reference.url, 'reference', reference.sourceNodeId));
  const seen = new Set<string>();
  const references = [...mentionRefs, ...fallbackRefs].filter((reference) => {
    const key = `${reference.role}:${reference.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return api.transformPrompt({
    providerId: typeof data.providerId === 'string' ? data.providerId : null,
    prompt: mentioned.prompt,
    aspectRatio: input.aspectRatio,
    resolution: input.resolution,
    durationSeconds: input.durationSeconds,
    references,
  });
}
