import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, MutableRefObject, ReactNode } from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Viewport,
} from '@xyflow/react';
import { ZoomSlider } from '../components/zoom-slider';
import type {
  CreationCanvasAssetOption,
  CreationCanvasDocument,
  CreationCanvasProgress,
} from '../../../../platform/contract';
import { edgeTypes } from '../edges/CreationEdge';
import { useViewportStorage } from '../hooks/useViewportStorage';
import { toFlowEdges, toFlowNodes } from '../model/adapter';
import { canConnect } from '../model/graph';
import type { CanvasSelection, CreationFlowEdge, CreationFlowInstance, CreationFlowNode } from '../model/types';
import { nodeTypes } from '../nodes/node-types';
import { CanvasContextMenu } from './CanvasContextMenu';

const MINIMAP_COLORS: Record<string, string> = {
  image: '#789b89',
  video: '#9c81ac',
  asset_image: '#d1a66e',
  local_image: '#8fa3b7',
};

export function CreationFlow({
  document,
  progress,
  selection,
  instanceRef,
  empty,
  assets,
  onSelectionChange,
  onMoveNodes,
  onConnectNodes,
  onCreateImage,
  onCreateVideo,
  onImport,
  onAddAsset,
}: {
  document: CreationCanvasDocument;
  progress: Record<string, CreationCanvasProgress>;
  selection: CanvasSelection;
  instanceRef: MutableRefObject<CreationFlowInstance | null>;
  empty: ReactNode;
  assets: CreationCanvasAssetOption[];
  onSelectionChange: (selection: CanvasSelection) => void;
  onMoveNodes: (nodes: CreationFlowNode[]) => void;
  onConnectNodes: (source: string, target: string) => void;
  onCreateImage: () => void;
  onCreateVideo: () => void;
  onImport: () => void;
  onAddAsset: (assetId: string) => void;
}): JSX.Element {
  const [nodes, setNodes, onNodesChange] = useNodesState<CreationFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CreationFlowEdge>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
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

  // 右键菜单开着时按 Esc 关掉
  useEffect(() => {
    if (!menu) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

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
    <div className="creation-canvas-surface relative h-full min-w-0 flex-1">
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
        onPaneContextMenu={(event) => {
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY });
        }}
        defaultEdgeOptions={{ type: 'creation' }}
        minZoom={0.2}
        maxZoom={1.6}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        nodesConnectable
        nodesDraggable
        elementsSelectable
        connectionLineStyle={{ stroke: '#9a7a58', strokeWidth: 2 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#c7bdb0" />
        <ZoomSlider
          position="bottom-left"
          className="!m-3 !rounded-md !border !border-border !bg-card/90 !p-1 shadow-sm"
        />
        <MiniMap
          className="!m-3 !rounded-md !border !border-border !bg-card/90 shadow-sm"
          nodeColor={(node) => MINIMAP_COLORS[node.type ?? ''] ?? '#b0a79b'}
          pannable={false}
          zoomable={false}
          style={{ width: 170, height: 110 }}
          maskColor="rgba(246, 243, 238, 0.72)"
        />
      </ReactFlow>
      {empty}
      {menu && (
        <CanvasContextMenu
          position={menu}
          assets={assets}
          onClose={() => setMenu(null)}
          onCreateImage={() => {
            setMenu(null);
            onCreateImage();
          }}
          onCreateVideo={() => {
            setMenu(null);
            onCreateVideo();
          }}
          onImport={() => {
            setMenu(null);
            onImport();
          }}
          onAddAsset={(assetId) => {
            setMenu(null);
            onAddAsset(assetId);
          }}
        />
      )}
    </div>
  );
}
