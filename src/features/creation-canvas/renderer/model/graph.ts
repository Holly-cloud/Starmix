import type {
  CreationCanvasEdge,
  CreationCanvasEdgeSlot,
  CreationCanvasNode,
} from '../../../../platform/contract';
import { checkNewEdge } from '../../../../platform/canvas/edge-rules.mjs';

function pathExists(from: string, to: string, edges: CreationCanvasEdge[]): boolean {
  const stack = [from];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of edges) if (edge.source === current) stack.push(edge.target);
  }
  return false;
}

/** 新边会不会接出一个环：从 target 出发能不能走回 source */
function wouldCreateCycle(source: string, target: string, edges: CreationCanvasEdge[]): boolean {
  return pathExists(target, source, edges);
}

export type ConnectCheck =
  | { ok: true; slot: CreationCanvasEdgeSlot }
  | { ok: false; reason: string };

export function canConnect(
  sourceId: string,
  targetId: string,
  nodes: CreationCanvasNode[],
  edges: CreationCanvasEdge[],
): ConnectCheck {
  const source = nodes.find((node) => node.id === sourceId);
  const target = nodes.find((node) => node.id === targetId);
  if (!source || !target) return { ok: false, reason: '连线节点不在当前画布中' };
  if (source.id === target.id) return { ok: false, reason: '节点不能连接自己' };
  if (edges.some((edge) => edge.source === sourceId && edge.target === targetId)) {
    return { ok: false, reason: '这两个节点已经连过了' };
  }
  const incoming = edges.filter((edge) => edge.target === targetId);
  const check = checkNewEdge(source.kind, target.kind, incoming);
  if (!check.ok) return check;
  if (wouldCreateCycle(sourceId, targetId, edges)) {
    return { ok: false, reason: '画布连线不能形成循环' };
  }
  return { ok: true, slot: check.slot };
}
