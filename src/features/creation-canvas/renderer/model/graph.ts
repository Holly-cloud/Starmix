import type { CreationCanvasEdge, CreationCanvasNode, CreationCanvasNodeKind } from '../../../../platform/contract';

/** 与主进程 validateDocument 保持一致的连接兼容规则 */
export function compatibleKinds(source: CreationCanvasNodeKind, target: CreationCanvasNodeKind): boolean {
  if (target === 'image') return source === 'asset_image' || source === 'local_image';
  if (target === 'video') return source === 'asset_image' || source === 'local_image' || source === 'image';
  return false;
}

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

export function wouldCreateCycle(source: string, target: string, edges: CreationCanvasEdge[]): boolean {
  return pathExists(target, source, edges);
}

export type ConnectCheck = { ok: true } | { ok: false; reason: string };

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
  if (!compatibleKinds(source.kind, target.kind)) {
    return { ok: false, reason: '素材与生成节点类型不兼容' };
  }
  if (edges.some((edge) => edge.source === sourceId && edge.target === targetId)) {
    return { ok: false, reason: '这两个节点已经连过了' };
  }
  if (target.kind === 'video' && edges.some((edge) => edge.target === targetId)) {
    return { ok: false, reason: '视频节点只支持一个明确的图片首帧输入' };
  }
  if (wouldCreateCycle(sourceId, targetId, edges)) {
    return { ok: false, reason: '画布连线不能形成循环' };
  }
  return { ok: true };
}
