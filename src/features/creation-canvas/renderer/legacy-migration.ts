import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';

interface LegacyRun {
  id: string;
  status: string;
  prompt: string;
  fileUrl: string | null;
  createdAt: number;
}

interface LegacyNode {
  id: string;
  kind: 'image' | 'video' | 'asset_image' | 'local_image';
  x: number;
  y: number;
  data: Record<string, unknown>;
  title: string;
  previewUrl: string | null;
  selectedRunId: string | null;
  runs: LegacyRun[];
}

interface LegacyEdge {
  id: string;
  source: string;
  target: string;
  position: number;
  slot: 'first' | 'last' | 'image' | 'audio' | null;
}

export interface LegacyCanvasDocument {
  nodes: LegacyNode[];
  edges: LegacyEdge[];
}

const IMAGE_SIZE = { nodeWidth: 260, nodeHeight: 200 };
const VIDEO_SIZE = { nodeWidth: 320, nodeHeight: 180 };

function pickedRun(node: LegacyNode): LegacyRun | undefined {
  const selected = node.runs.find((run) => run.id === node.selectedRunId && run.status === 'succeeded' && run.fileUrl);
  return selected ?? [...node.runs].reverse().find((run) => run.status === 'succeeded' && run.fileUrl);
}

function sourceUrl(node: LegacyNode): string {
  return pickedRun(node)?.fileUrl ?? node.previewUrl ?? '';
}

/**
 * 把旧 SQLite 画布文档转成画布节点：图片/视频取当前选中的成功结果，
 * 资产图与本地图转成 source-image，连线保留，视频素材位改写成 videoReferences。
 * 返回迁移的节点数。
 */
export function seedLegacyCanvas(document: LegacyCanvasDocument): number {
  if (!document.nodes.length) return 0;
  const store = useAppStore.getState();
  const nodes = document.nodes.map((node) => {
    const label = node.title || '未命名节点';
    const prompt = typeof node.data.prompt === 'string' ? node.data.prompt : pickedRun(node)?.prompt ?? '';
    const url = sourceUrl(node);
    const position = { x: node.x, y: node.y };
    if (node.kind === 'image') {
      const data = {
        type: 'ai-image',
        label,
        prompt,
        status: url ? 'success' : 'idle',
        ...(url ? { imageUrl: url, thumbnailUrl: url, sourceUrl: url } : {}),
        ...(typeof node.data.aspectRatio === 'string' ? { aspectRatio: node.data.aspectRatio } : {}),
        ...(typeof node.data.imageSize === 'string' ? { imageSize: node.data.imageSize } : {}),
        ...IMAGE_SIZE,
      } as unknown as BaseNodeData;
      return { id: node.id, type: 'ai-image', position, data };
    }
    if (node.kind === 'video') {
      const data = {
        type: 'ai-video',
        label,
        prompt,
        status: url ? 'success' : 'idle',
        ...(url ? { videoUrl: url, thumbnailUrl: url, sourceUrl: url } : {}),
        ...(typeof node.data.durationSeconds === 'number' ? { seedanceDuration: node.data.durationSeconds } : {}),
        ...(typeof node.data.aspectRatio === 'string' ? { seedanceRatio: node.data.aspectRatio } : {}),
        ...VIDEO_SIZE,
      } as unknown as BaseNodeData;
      return { id: node.id, type: 'ai-video', position, data };
    }
    const data = {
      type: 'source-image',
      role: 'source',
      label,
      status: 'success',
      imageUrl: url,
      ...(typeof node.data.filePath === 'string' ? { filePath: node.data.filePath } : {}),
      ...(node.kind === 'asset_image'
        ? {
            starmix: {
              ...(typeof node.data.assetId === 'string' ? { assetId: node.data.assetId } : {}),
              ...(typeof node.data.versionId === 'string' ? { versionId: node.data.versionId } : {}),
              ...(typeof node.data.imageId === 'string' ? { imageId: node.data.imageId } : {}),
            },
          }
        : {}),
      ...IMAGE_SIZE,
    } as unknown as BaseNodeData;
    return { id: node.id, type: 'source-image', position, data };
  });

  const edges = document.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: 'default',
  }));

  store.addNodesWithEdges(nodes, edges);

  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  type Role = 'reference' | 'first_frame' | 'last_frame';
  const references = new Map<string, Array<{ id: string; url: string; role: Role; label: string; kind: 'frame'; sourceNodeId: string }>>();
  for (const edge of document.edges) {
    const target = byId.get(edge.target);
    const source = byId.get(edge.source);
    if (!target || target.kind !== 'video' || !source) continue;
    const url = sourceUrl(source);
    if (!url) continue;
    const role: Role = edge.slot === 'first' ? 'first_frame' : edge.slot === 'last' ? 'last_frame' : 'reference';
    const list = references.get(target.id) ?? [];
    list.push({ id: source.id, url, role, label: source.title, kind: 'frame', sourceNodeId: source.id });
    references.set(target.id, list);
  }
  for (const [nodeId, videoReferences] of references) {
    store.updateNodeData(nodeId, { videoReferences });
  }
  return nodes.length;
}
