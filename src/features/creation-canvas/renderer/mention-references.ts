import { getCanvasNodeById } from '@canvas/utils/canvasRenderProjection';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';

const MENTION_TOKEN = /@\{([^:}]+):([^}]*)\}/g;
// 宿主只能直接读取本地媒体；data: 或远程地址不作为参考图提交。
const LOCAL_MEDIA = /^(starmix-media:|file:|[a-z]:[\\/]|\/)/i;

export interface MentionImageReference {
  url: string;
  sourceNodeId: string;
}

/**
 * 把提示词里的 @ 节点引用改写成模型能识别的 {image N}，并返回按顺序对应的图片。
 * N 与生成桥最终提交的参考图顺序一致；引用的节点没有本地图片时保留原文标签。
 */
export function resolveMentionImageReferences(prompt: string): {
  prompt: string;
  images: MentionImageReference[];
} {
  const { nodes } = useAppStore.getState();
  const images: MentionImageReference[] = [];
  const text = prompt.replace(MENTION_TOKEN, (whole, nodeId: string, label: string) => {
    const data = getCanvasNodeById(nodes, nodeId)?.data as BaseNodeData | undefined;
    const url = typeof data?.imageUrl === 'string' ? data.imageUrl.trim() : '';
    if (!url || !LOCAL_MEDIA.test(url)) return label || whole;
    images.push({ url, sourceNodeId: nodeId });
    return `{image ${images.length}}`;
  });
  return { prompt: text, images };
}
