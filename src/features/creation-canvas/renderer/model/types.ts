import type { Edge, Node, ReactFlowInstance } from '@xyflow/react';
import type { CreationCanvasNode, CreationCanvasNodeKind } from '../../../../platform/contract';

/** 画布节点固定宽度；高度由内容决定，自动布局只用估算值 */
export const NODE_WIDTH = 288;
export const GENERATOR_NODE_HEIGHT = 268;
export const ASSET_NODE_HEIGHT = 238;
export const NODE_LIMIT = 200;
export const EDGE_LIMIT = 600;

export const NODE_KIND_LABEL: Record<CreationCanvasNodeKind, string> = {
  image: '图片生成',
  video: '视频生成',
  asset_image: '资产图片',
  local_image: '本地图片',
};

export type CanvasSelection = { type: 'node'; id: string } | { type: 'edge'; id: string } | null;

export function isGeneratorKind(kind: CreationCanvasNodeKind): kind is 'image' | 'video' {
  return kind === 'image' || kind === 'video';
}

export function nodeData(node: CreationCanvasNode): Record<string, unknown> {
  return node.data && typeof node.data === 'object' ? node.data : {};
}

export function textData(node: CreationCanvasNode, key: string, fallback = ''): string {
  const value = nodeData(node)[key];
  return typeof value === 'string' ? value : fallback;
}

export function statusLabel(status: string): string {
  return status === 'succeeded'
    ? '完成'
    : status === 'failed'
      ? '失败'
      : status === 'cancelled'
        ? '已取消'
        : status === 'running'
          ? '生成中'
          : '排队中';
}

export type NodeStatus = 'running' | 'done' | 'failed' | 'idle';

export function nodeStatus(node: CreationCanvasNode, running: boolean): NodeStatus {
  if (running) return 'running';
  if (node.selectedRunId) return 'done';
  if (node.runs.some((run) => run.status === 'failed')) return 'failed';
  return 'idle';
}

export interface CreationFlowNodeData extends Record<string, unknown> {
  node: CreationCanvasNode;
  progress: number | null;
  running: boolean;
}

export type CreationFlowNode = Node<CreationFlowNodeData, CreationCanvasNodeKind>;
export type CreationFlowEdge = Edge;
export type CreationFlowInstance = ReactFlowInstance<CreationFlowNode, CreationFlowEdge>;
