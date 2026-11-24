import { useCallback, useEffect, useRef } from 'react';
import type { JSX, MutableRefObject, ReactNode } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { CreationCanvasDocument, CreationCanvasProgress } from '../../../platform/contract';
import { edgeTypes } from './edges/CreationEdge';
import { useViewportStorage } from './hooks/useViewportStorage';
import { toFlowEdges, toFlowNodes } from './model/adapter';
import { canConnect } from './model/graph';
import type { CanvasSelection, CreationFlowEdge, CreationFlowInstance, CreationFlowNode } from './model/types';
import { nodeTypes } from './nodes/nodeTypes';

export function CreationFlow({
  document,
  progress,
  selection,
  instanceRef,
  empty,
  onSelectionChange,
  onMoveNodes,
  onConnectNodes,
}: {
  document: CreationCanvasDocument;
  progress: Record<string, CreationCanvasProgress>;
  selection: CanvasSelection;
  instanceRef: MutableRefObject<CreationFlowInstance | null>;
  empty: ReactNode;
  onSelectionChange: (selection: CanvasSelection) => void;
  onMoveNodes: (nodes: CreationFlowNode[]) => void;
  onConnectNodes: (source: string, target: string) => void;
}): JSX.Element {
  const [nodes, setNodes, onNodesChange] = useNodesState<CreationFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CreationFlowEdge>([]);
  const draggingRef = useRef<Set<string>>(new Set());
  const viewportTimer = useRef<number | null>(null);
  const { read, write } = useViewportStorage(document.id);

  useEffect(() => {
    setNodes((current) => {
      const existing = new Map(current.map((node) => [node.id, node]));
      return toFlowNodes(document, progress, selection).map((node) => {
        const prior = existing.get(node.id);
        if (prior && draggingRef.current.has(node.id)) return { ...node, position: prior.position };
        return node;
      });
    });
  }, [document, progress, selection, setNodes]);

  useEffect(() => {
    setEdges(toFlowEdges(document, selection));
  }, [document, selection, setEdges]);

  useEffect(
    () => () => {
      if (viewportTimer.current !== null) window.clearTimeout(viewportTimer.current);
    },
    [],
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes, edges: selectedEdges }: { nodes: CreationFlowNode[]; edges: CreationFlowEdge[] }) => {
      if (selectedNodes.length > 0) onSelectionChange({ type: 'node', id: selectedNodes[0].id });
      else if (selectedEdges.length > 0) onSelectionChange({ type: 'edge', id: selectedEdges[0].id });
      else onSelectionChange(null);
    },
    [onSelectionChange],
  );

  const handleNodeDragStart = useCallback((_event: MouseEvent | TouchEvent, node: CreationFlowNode) => {
    draggingRef.current.add(node.id);
  }, []);

  const handleNodeDragStop = useCallback(
    (_event: MouseEvent | TouchEvent, _node: CreationFlowNode, dragged: CreationFlowNode[]) => {
      onMoveNodes(dragged);
      draggingRef.current.clear();
    },
    [onMoveNodes],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (connection.source && connection.target) onConnectNodes(connection.source, connection.target);
    },
    [onConnectNodes],
  );

  const handleIsValidConnection = useCallback(
    (connection: Connection | { source: string; target: string }) =>
      Boolean(connection.source && connection.target) &&
      canConnect(connection.source, connection.target, document.nodes, document.edges).ok,
    [document.edges, document.nodes],
  );

  const handleInit = useCallback(
    (instance: CreationFlowInstance) => {
      instanceRef.current = instance;
      const saved = read();
      if (saved) {
        void instance.setViewport(saved);
        return;
      }
      window.setTimeout(() => {
        void instance.fitView({ padding: 0.2, maxZoom: 1 });
      }, 0);
    },
    [instanceRef, read],
  );

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      if (viewportTimer.current !== null) window.clearTimeout(viewportTimer.current);
      viewportTimer.current = window.setTimeout(() => write(viewport), 250);
    },
    [write],
  );

  return (
    <div className="creation-canvas__flow">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onSelectionChange={handleSelectionChange}
        onConnect={handleConnect}
        isValidConnection={handleIsValidConnection}
        onInit={handleInit}
        onMoveEnd={handleMoveEnd}
        onPaneClick={() => onSelectionChange(null)}
        defaultEdgeOptions={{ type: 'creation' }}
        minZoom={0.2}
        maxZoom={1.6}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        nodesConnectable
        nodesDraggable
        elementsSelectable
        connectionLineStyle={{ stroke: '#988f81', strokeWidth: 2 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#cbc3b7" />
        <Controls showInteractive={false} />
        <MiniMap
          nodeColor={(node) => {
            const kind = node.type;
            return kind === 'image' ? '#789b89' : kind === 'video' ? '#9c81ac' : '#d1a66e';
          }}
          pannable={false}
          zoomable={false}
          style={{ width: 150, height: 100 }}
          maskColor="rgba(248, 247, 244, 0.72)"
        />
      </ReactFlow>
      {empty}
    </div>
  );
}
