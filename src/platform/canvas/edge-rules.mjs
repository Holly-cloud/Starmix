// 旧画布迁移用到的素材位规则：老数据的 slot 按来源类型兜底。

/** 视频节点的四个素材位 */
export const EDGE_SLOTS = ['first', 'last', 'image', 'audio'];

/** 音频类来源（P1 才有节点，规则先在这里备好） */
function isAudioSourceKind(kind) {
  return kind === 'local_audio';
}

/** 老数据没有 slot 时的落位 */
export function defaultSlotOf(sourceKind) {
  return isAudioSourceKind(sourceKind) ? 'audio' : 'image';
}
