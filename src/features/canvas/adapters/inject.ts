/**
 * 画布注入接口：从 CanvasBoard 生成 React Flow 节点与连线
 * 这是画布与业务数据的唯一适配层
 */

import type { Node, Edge } from '@xyflow/react';
import type { CanvasBoard } from '../../../platform/contract';
import { autoLayout, extractAssetReferences } from '../board/layout';

export interface InjectResult {
  nodes: Node[];
  edges: Edge[];
}

/**
 * 注入接口：从 CanvasBoard 生成画布数据
 */
export function injectEpisode(board: CanvasBoard): InjectResult {
  const segments = board.segments;
  const assets = extractAssetReferences(segments);

  return autoLayout(segments, assets);
}
