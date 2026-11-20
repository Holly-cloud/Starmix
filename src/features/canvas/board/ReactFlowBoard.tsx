/**
 * React Flow 画布容器
 * 承载段落节点与资产节点，提供缩放、拖拽、选中等交互
 */

import { useCallback, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './styles/nodes.css';

import { SegmentNode, AssetNode } from './nodes';

export interface ReactFlowBoardProps {
  /** 初始节点 */
  nodes: Node[];
  /** 初始连线 */
  edges: Edge[];
  /** 节点点击回调 */
  onNodeClick?: (nodeId: string, nodeType: string) => void;
}

const nodeTypes: NodeTypes = {
  segment: SegmentNode,
  asset: AssetNode,
};

export function ReactFlowBoard({ nodes: initialNodes, edges: initialEdges, onNodeClick }: ReactFlowBoardProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      onNodeClick?.(node.id, node.type ?? 'unknown');
    },
    [onNodeClick]
  );

  // 当外部数据更新时，更新节点和边
  useMemo(() => {
    setNodes(initialNodes);
    setEdges(initialEdges);
  }, [initialNodes, initialEdges, setNodes, setEdges]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onNodeClick={handleNodeClick}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.5}
      maxZoom={1.5}
      defaultViewport={{ x: 0, y: 0, zoom: 1 }}
      nodesDraggable
      nodesConnectable={false}
      elementsSelectable
    >
      <Background gap={16} size={1} color="#1E2636" />
      <Controls />
      <MiniMap
        nodeColor={(node) => (node.type === 'segment' ? '#38BDF8' : '#6EE7B7')}
        maskColor="rgba(5, 7, 12, 0.8)"
        style={{
          background: '#0F131C',
          border: '1px solid #1E2636',
        }}
      />
    </ReactFlow>
  );
}
