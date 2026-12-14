import type { Edge, Node } from '@xyflow/react';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';

/** 主进程给的清单；只有语义与初始坐标，节点形态由这里决定 */
export interface CanvasSeedAsset {
  key: string;
  name: string;
  imageUrl: string;
  filePath: string;
  assetId: string;
  versionId: string;
  x: number;
  y: number;
}

export interface CanvasSeedSegment {
  segmentId: string;
  seq: number;
  title: string;
  durationSeconds: number;
  prompt: string;
  assetKeys: string[];
  x: number;
  y: number;
}

export interface CanvasSeed {
  episodeId: string;
  setId: string | null;
  name: string;
  aspectRatio: string;
  segments: CanvasSeedSegment[];
  assets: CanvasSeedAsset[];
  missingAssetNames: string[];
}

export interface CanvasSeedStats {
  addedSegments: number;
  addedAssets: number;
  addedEdges: number;
}

const ASSET_SIZE = { nodeWidth: 260, nodeHeight: 200 };
const VIDEO_SIZE = { nodeWidth: 320, nodeHeight: 180 };

function assetNodeId(key: string): string {
  return `stmt-asset-${key}`;
}

function segmentNodeId(segmentId: string): string {
  return `stmt-seg-${segmentId}`;
}

function edgeId(segmentId: string, assetKey: string): string {
  return `stmt-edge-${segmentId}-${assetKey}`;
}

function segmentLabel(segment: CanvasSeedSegment): string {
  const title = segment.title.trim().slice(0, 24);
  return title ? `第 ${segment.seq} 段 · ${title}` : `第 ${segment.seq} 段`;
}

/**
 * 把分镜清单铺进当前画布。
 *
 * 节点 id 按段 / 图片固定，重复点只补齐新东西：已有的段不会被改写，
 * 用户能在画布上放心改提示词、挪位置。连线按清单里 assetKeys 的顺序加，
 * 这个顺序就是提示词里图号的顺序，不要改。
 */
export function applyCanvasSeed(seed: CanvasSeed): CanvasSeedStats {
  const store = useAppStore.getState();
  const existingNodes = new Set(store.nodes.map((node) => node.id));
  const existingEdges = new Set(store.edges.map((edge) => edge.id));

  const nodes: Node<BaseNodeData>[] = [];
  const freshSegments: CanvasSeedSegment[] = [];
  let addedAssets = 0;

  for (const asset of seed.assets) {
    const id = assetNodeId(asset.key);
    if (existingNodes.has(id)) continue;
    addedAssets += 1;
    nodes.push({
      id,
      type: 'source-image',
      position: { x: asset.x, y: asset.y },
      data: {
        type: 'source-image',
        role: 'source',
        status: 'success',
        label: asset.name,
        imageUrl: asset.imageUrl,
        filePath: asset.filePath,
        starmix: { assetId: asset.assetId, versionId: asset.versionId, imageId: asset.key },
        ...ASSET_SIZE,
      } as unknown as BaseNodeData,
    });
  }

  for (const segment of seed.segments) {
    const id = segmentNodeId(segment.segmentId);
    if (existingNodes.has(id)) continue;
    freshSegments.push(segment);
    nodes.push({
      id,
      type: 'ai-video',
      position: { x: segment.x, y: segment.y },
      data: {
        type: 'ai-video',
        label: segmentLabel(segment),
        // 先带原文，避免插入时被画布项目默认值盖掉画幅与时长；
        // 连线会把 @{id:label} 追加到末尾，插完再覆盖一次。
        prompt: segment.prompt,
        status: 'idle',
        seedanceRatio: seed.aspectRatio,
        seedanceDuration: segment.durationSeconds,
        starmix: { episodeId: seed.episodeId, segmentId: segment.segmentId, source: 'shots' },
        ...VIDEO_SIZE,
      } as unknown as BaseNodeData,
    });
  }

  const edges: Edge[] = [];
  for (const segment of seed.segments) {
    const target = segmentNodeId(segment.segmentId);
    for (const key of segment.assetKeys) {
      const source = assetNodeId(key);
      if (!existingNodes.has(source) && !seed.assets.some((asset) => asset.key === key)) continue;
      const id = edgeId(segment.segmentId, key);
      if (existingEdges.has(id)) continue;
      edges.push({ id, source, sourceHandle: 'right', target, targetHandle: 'left', type: 'default' });
    }
  }

  const stats: CanvasSeedStats = {
    addedSegments: freshSegments.length,
    addedAssets,
    addedEdges: edges.length,
  };

  if (nodes.length > 0) {
    store.addNodesWithEdges(nodes, edges);
  } else if (edges.length > 0) {
    // 节点都在、只缺线（比如上次注入时资产还没出图）：直接补边，
    // 不走 addNodesWithEdges，免得它把 @{id:label} 追加进已有段提示词。
    store.commitToHistory();
    store.setEdges([...useAppStore.getState().edges, ...edges]);
  }
  if (stats.addedSegments === 0 && stats.addedAssets === 0 && stats.addedEdges === 0) return stats;

  for (const segment of freshSegments) {
    store.updateNodeData(segmentNodeId(segment.segmentId), { prompt: segment.prompt });
  }

  return stats;
}
