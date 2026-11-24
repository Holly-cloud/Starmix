import type {
  CreationCanvasDocument,
  CreationCanvasNode,
  CreationCanvasProgress,
} from '../../../../platform/contract';
import {
  NODE_WIDTH,
  nodeData,
  type CanvasSelection,
  type CreationFlowEdge,
  type CreationFlowNode,
  type CreationFlowNodeData,
} from './types';

interface CachedData {
  data: CreationFlowNodeData;
  progress: number | null;
  running: boolean;
}

const dataCache = new WeakMap<CreationCanvasNode, CachedData>();

function runningRun(node: CreationCanvasNode) {
  return node.runs.find((run) => run.status === 'running' || run.status === 'queued');
}

export function toFlowNodes(
  document: CreationCanvasDocument,
  progress: Record<string, CreationCanvasProgress>,
  selection: CanvasSelection,
): CreationFlowNode[] {
  return document.nodes.map((node) => {
    const run = runningRun(node);
    const currentProgress = run ? progress[run.jobId]?.progress ?? run.progress : null;
    const running = Boolean(run);
    const cached = dataCache.get(node);
    let data: CreationFlowNodeData;
    if (cached && cached.progress === currentProgress && cached.running === running) {
      data = cached.data;
    } else {
      data = { node, progress: currentProgress, running };
      dataCache.set(node, { data, progress: currentProgress, running });
    }
    return {
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      data,
      selected: selection?.type === 'node' && selection.id === node.id,
      style: { width: NODE_WIDTH },
      draggable: true,
      connectable: true,
      deletable: false,
    };
  });
}

export function toFlowEdges(document: CreationCanvasDocument, selection: CanvasSelection): CreationFlowEdge[] {
  return [...document.edges]
    .sort((left, right) => left.position - right.position)
    .map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'creation',
      selected: selection?.type === 'edge' && selection.id === edge.id,
      deletable: false,
    }));
}

/** 把 React Flow 的最终坐标写回业务文档；没有实际位移时返回 null */
export function applyPositions(
  document: CreationCanvasDocument,
  flowNodes: CreationFlowNode[],
): CreationCanvasDocument | null {
  const positions = new Map(flowNodes.map((node) => [node.id, node.position]));
  let changed = false;
  const nodes = document.nodes.map((node) => {
    const position = positions.get(node.id);
    if (!position) return node;
    const x = Math.round(position.x * 10) / 10;
    const y = Math.round(position.y * 10) / 10;
    if (Math.abs(x - node.x) < 0.5 && Math.abs(y - node.y) < 0.5) return node;
    changed = true;
    return { ...node, x, y };
  });
  return changed ? { ...document, nodes } : null;
}

/** 轮询合并：只接收服务端运行结果，绝不覆盖本地节点坐标与编辑中的参数 */
export function mergeServerRuns(
  current: CreationCanvasDocument,
  fresh: CreationCanvasDocument,
): CreationCanvasDocument {
  return {
    ...current,
    nodes: current.nodes.map((node) => {
      const serverNode = fresh.nodes.find((item) => item.id === node.id);
      if (!serverNode) return node;
      const runsChanged =
        serverNode.runs.length !== node.runs.length ||
        serverNode.runs.some((run) => {
          const old = node.runs.find((item) => item.id === run.id);
          return !old || old.status !== run.status || old.progress !== run.progress || old.fileUrl !== run.fileUrl;
        });
      if (
        !runsChanged &&
        serverNode.selectedRunId === node.selectedRunId &&
        serverNode.previewUrl === node.previewUrl &&
        serverNode.isStale === node.isStale
      ) {
        return node;
      }
      return {
        ...node,
        runs: serverNode.runs,
        selectedRunId: serverNode.selectedRunId ?? node.selectedRunId,
        previewUrl: serverNode.selectedRunId ? serverNode.previewUrl : node.previewUrl,
        data: serverNode.selectedRunId
          ? { ...nodeData(node), selectedRunId: serverNode.selectedRunId }
          : node.data,
        isStale: serverNode.isStale,
      };
    }),
  };
}
