// 画布连线的结构规则：哪两种节点能连、连到视频的哪个素材位、存盘时什么算不合法。
//
// 为什么单独一个模块：这套判断界面（拖线时）和主进程（存盘时）都要用。
// 早先两边各写一份，改一处漏一处——界面上不报错，存盘时才被拒，或者反过来。
// 这里只做纯结构判断，不读数据库、不认识模型；数量上限按模型在生成前另判。

/** 视频节点的四个素材位 */
export const EDGE_SLOTS = ['first', 'last', 'image', 'audio'];

/** 图片类来源（资产图 / 本地图 / 图片生成结果） */
export function isImageSourceKind(kind) {
  return kind === 'asset_image' || kind === 'local_image' || kind === 'image';
}

/** 音频类来源（P1 才有节点，规则先在这里备好） */
export function isAudioSourceKind(kind) {
  return kind === 'local_audio';
}

/** 老数据没有 slot 时的落位 */
export function defaultSlotOf(sourceKind) {
  return isAudioSourceKind(sourceKind) ? 'audio' : 'image';
}

/** 某条边实际生效的槽位 */
export function slotOf(edge, sourceKind) {
  const slot = edge?.slot;
  return EDGE_SLOTS.includes(slot) ? slot : defaultSlotOf(sourceKind);
}

/** 这个来源能不能放进这个槽位 */
export function slotAccepts(sourceKind, slot) {
  if (slot === 'audio') return isAudioSourceKind(sourceKind);
  if (slot === 'first' || slot === 'last' || slot === 'image') return isImageSourceKind(sourceKind);
  return false;
}

function groupOf(slot) {
  return slot === 'audio' ? 'audio' : slot === 'first' || slot === 'last' ? 'frames' : 'images';
}

/**
 * 新连一条边时该落在哪个槽位。
 * 返回 null = 这一组与已有素材互斥（首尾帧 vs 参考图/音频），接不了。
 */
export function slotForNewEdge(sourceKind, edges) {
  // 老边没有 slot：历史数据只有图片参考，按 image 算
  const slots = edges.map((edge) => (EDGE_SLOTS.includes(edge.slot) ? edge.slot : 'image'));
  const groups = new Set(slots.map(groupOf));
  if (isAudioSourceKind(sourceKind)) return groups.has('frames') ? null : 'audio';
  if (groups.has('frames')) {
    if (!slots.includes('first')) return 'first';
    if (!slots.includes('last')) return 'last';
    return null;
  }
  return 'image';
}

/**
 * 拖一条线之前问一句能不能连。
 * @returns {{ ok: true, slot: string } | { ok: false, reason: string }}
 */
export function checkNewEdge(sourceKind, targetKind, edges) {
  if (sourceKind === 'video') {
    return { ok: false, reason: '视频结果不能作为素材输入' };
  }
  if (isAudioSourceKind(sourceKind) && targetKind !== 'video') {
    return { ok: false, reason: '音频只能接到视频节点的参考音频位' };
  }
  if (!isImageSourceKind(sourceKind) && !isAudioSourceKind(sourceKind)) {
    return { ok: false, reason: '这个节点不能作为素材输入' };
  }
  const slot = slotForNewEdge(sourceKind, edges);
  if (!slot) {
    return {
      ok: false,
      reason: '首尾帧与参考图/参考音频不能同时使用，先移除其中一组再连',
    };
  }
  if (targetKind === 'image' && slot !== 'image') {
    return { ok: false, reason: '图片节点只接参考图' };
  }
  return { ok: true, slot };
}

/**
 * 存盘时的整体校验：只看结构，不看数量。
 *
 * @param {Array<{ id: string, source: string, target: string, slot?: string | null }>} edges
 * @param {(nodeId: string) => string | null} kindOf 取节点类型
 * @returns {string | null} 第一条问题的说明
 */
export function validateEdgeStructure(edges, kindOf) {
  /** @type {Map<string, string[]>} */
  const byTarget = new Map();
  for (const edge of edges) {
    const sourceKind = kindOf(edge.source);
    const targetKind = kindOf(edge.target);
    if (!sourceKind || !targetKind) return '连线节点不在当前画布中';
    const slot = slotOf(edge, sourceKind);
    if (!slotAccepts(sourceKind, slot)) return '素材与槽位不匹配';
    if (targetKind !== 'video' && targetKind !== 'image') return '素材只能接到生成节点';
    if (targetKind === 'image' && slot !== 'image') return '图片节点只接参考图';
    if (slot === 'audio' && targetKind === 'image') return '图片节点不接音频';
    const slots = byTarget.get(edge.target) ?? [];
    slots.push(slot);
    byTarget.set(edge.target, slots);
  }
  for (const [targetId, slots] of byTarget) {
    if (kindOf(targetId) !== 'video') continue;
    if (slots.filter((slot) => slot === 'first').length > 1) return '首帧只能有一个';
    if (slots.filter((slot) => slot === 'last').length > 1) return '尾帧只能有一个';
    const groups = new Set(slots.map(groupOf));
    if (groups.has('frames') && (groups.has('images') || groups.has('audio'))) {
      return '首尾帧与参考图/参考音频不能同时使用';
    }
  }
  return null;
}
