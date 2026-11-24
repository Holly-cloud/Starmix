import type { CreationCanvasEdge, CreationCanvasNode } from '../../../../platform/contract';
import { ASSET_NODE_HEIGHT, GENERATOR_NODE_HEIGHT, isGeneratorKind, NODE_WIDTH } from './types';

const PADDING = 80;
const COLUMN_GAP = 120;
const ROW_GAP = 28;

/**
 * 无第三方依赖的依赖分层布局：
 * 先按最长路径计算层级，再在层内沿用当前纵向顺序。
 * 有环或断链的节点放到最后一层，避免覆盖用户已有坐标时无限循环。
 */
export function layoutCreationNodes(
  nodes: CreationCanvasNode[],
  edges: CreationCanvasEdge[],
): CreationCanvasNode[] {
  if (nodes.length === 0) return nodes;
  const ids = new Set(nodes.map((node) => node.id));
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of nodes) {
    incoming.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
    outgoing.get(edge.source)!.push(edge.target);
  }

  const layer = new Map<string, number>();
  for (const node of nodes) layer.set(node.id, 0);
  const queue = nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).map((node) => node.id);
  const processed = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (processed.has(id)) continue;
    processed.add(id);
    for (const next of outgoing.get(id) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, (layer.get(id) ?? 0) + 1));
      incoming.set(next, (incoming.get(next) ?? 1) - 1);
      if ((incoming.get(next) ?? 0) <= 0) queue.push(next);
    }
  }

  const maxLayer = Math.max(0, ...nodes.map((node) => layer.get(node.id) ?? 0));
  const groups = new Map<number, CreationCanvasNode[]>();
  for (const node of nodes) {
    const depth = processed.has(node.id) ? layer.get(node.id) ?? 0 : maxLayer + 1;
    groups.set(depth, [...(groups.get(depth) ?? []), node]);
  }

  const positions = new Map<string, { x: number; y: number }>();
  for (const depth of [...groups.keys()].sort((left, right) => left - right)) {
    const group = groups.get(depth)!.sort((left, right) => left.y - right.y || left.x - right.x);
    let y = PADDING;
    for (const node of group) {
      positions.set(node.id, {
        x: PADDING + depth * (NODE_WIDTH + COLUMN_GAP),
        y,
      });
      y += (isGeneratorKind(node.kind) ? GENERATOR_NODE_HEIGHT : ASSET_NODE_HEIGHT) + ROW_GAP;
    }
  }

  return nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, x: position.x, y: position.y } : node;
  });
}
