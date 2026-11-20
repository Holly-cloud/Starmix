/**
 * 画布自动布局算法
 * 规则：段落节点纵向排列，资产节点横向右侧排列，连线表示依赖关系
 */

import type { Node, Edge } from '@xyflow/react';
import type { CanvasSegmentView } from '../../../platform/contract';

export interface LayoutConfig {
  /** 段落垂直间距 */
  segmentSpacingY: number;
  /** 资产右偏移 */
  assetOffsetX: number;
  /** 资产垂直间距 */
  assetSpacingY: number;
  /** 节点宽度（用于计算位置�� */
  nodeWidth: number;
  /** 节点高度（用于计算位置） */
  nodeHeight: number;
}

const DEFAULT_CONFIG: LayoutConfig = {
  segmentSpacingY: 120,
  assetOffsetX: 400,
  assetSpacingY: 80,
  nodeWidth: 280,
  nodeHeight: 100,
};

export interface AssetReference {
  assetId: string;
  versionId: string;
  type: 'character' | 'scene' | 'prop';
  name: string;
  versionLabel: string;
  /** 引用此资产的段落 ID 列表 */
  usedBySegments: string[];
}

export interface LayoutResult {
  nodes: Node[];
  edges: Edge[];
}

/**
 * 自动布局：段落纵向排列，资产横向右侧排列
 */
export function autoLayout(
  segments: CanvasSegmentView[],
  assets: AssetReference[],
  config?: Partial<LayoutConfig>
): LayoutResult {
  const cfg = { ...DEFAULT_CONFIG, ...config };

  const nodes: Node[] = [];
  const edges: Edge[] = [];

  // 1. 段落节点：纵向排列
  segments.forEach((segment, index) => {
    nodes.push({
      id: segment.id,
      type: 'segment',
      position: { x: 0, y: index * cfg.segmentSpacingY },
      data: {
        segmentId: segment.id,
        seq: segment.seq,
        title: segment.title,
        durationTarget: segment.durationTarget,
        shotCount: segment.shotCount,
        valid: segment.valid,
        stale: segment.stale,
        blocked: segment.blocked,
        outputs: segment.outputs,
        selected: segment.selected,
      },
    });
  });

  // 2. 资产节点：横向右侧排列
  assets.forEach((asset, index) => {
    const assetNodeId = `asset-${asset.versionId}`;
    nodes.push({
      id: assetNodeId,
      type: 'asset',
      position: {
        x: cfg.assetOffsetX,
        y: index * cfg.assetSpacingY,
      },
      data: {
        assetId: asset.assetId,
        versionId: asset.versionId,
        type: asset.type,
        name: asset.name,
        versionLabel: asset.versionLabel,
      },
    });

    // 3. 连线：段落 → 资产
    asset.usedBySegments.forEach((segmentId) => {
      edges.push({
        id: `${segmentId}-${assetNodeId}`,
        source: segmentId,
        target: assetNodeId,
        type: 'default',
        animated: false,
        style: { stroke: 'var(--border)', strokeWidth: 1 },
      });
    });
  });

  return { nodes, edges };
}

/**
 * 从段落列表提取资产引用关系
 * （当前简化版：假设资产数据从外部传入；实际实现需要从 segment.outputs 提取）
 */
export function extractAssetReferences(_segments: CanvasSegmentView[]): AssetReference[] {
  // TODO: 实际实现需要从段落的 outputs 提取资产引用
  // 目前返回空数组，等资产数据结构明确后再补充
  return [];
}
