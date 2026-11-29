import type { NodeTypes } from '@xyflow/react';
import { CreationNode } from './CreationNode';

/** 模块级常量：React Flow 要求 nodeTypes 引用稳定 */
export const nodeTypes: NodeTypes = {
  image: CreationNode,
  video: CreationNode,
  asset_image: CreationNode,
  local_image: CreationNode,
};
