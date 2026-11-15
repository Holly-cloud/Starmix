// 拆镜以原文为依据；资产库与模型生成的承接都不能补写剧情。
export const SPLIT_GROUNDING_RULES = [
  '【剧情依据与资产使用】',
  '本段剧本决定当前时间、地点、出场人物与事件；原文上下文只用于辨认所指、确认地点与人物，不得提前拍摄后文事件。',
  '上一段结尾是模型生成的参考，可能有错；与原文冲突或原文发生转场时，以原文为准，不得延续错误地点。',
  '可用资产只是外观参考与绑定候选，不代表本段发生在那里。资产描述中的经历、动作、地点不得当作当前剧情。',
  '缺少当前场景或人物资产时，照原文拍摄并写入 missing；禁止用库里的其他场景或角色顶替。',
  '第 1 段的 carryIn 只写本段原文明示的起始状态，不推断上一集结尾，不补写赶路过程或未交代的地名。',
  'carryIn、carryOut、镜头、音景与配乐都必须符合本段原文；输出示例只说明格式，不能借用示例的人物、地点、事件。',
].join('\n');

/** 先按本集原文筛选，再限数，避免早期资产挤掉本集资产。 */
export function selectSplitAssets(rows, source, limit = 40) {
  const text = String(source ?? '').normalize('NFKC').toLowerCase();
  return rows.filter((row) => text.includes(row.name.normalize('NFKC').toLowerCase())).slice(0, limit);
}

/** 长篇只提供本段附近的原文；找不到时不拿开篇冒充当前场景。 */
export function splitStoryContext(source, segmentText) {
  const text = String(source ?? '').replace(/\s+/g, ' ').trim();
  const segment = String(segmentText ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= 6000) return text || segment;
  // 切块会在句间插入换行，不能要求空白位置与原文完全一致。
  const positions = [];
  let compact = '';
  for (let index = 0; index < text.length; index += 1) {
    if (/\s/.test(text[index])) continue;
    compact += text[index];
    positions.push(index);
  }
  const needle = segment.replace(/\s/g, '');
  const found = needle ? compact.indexOf(needle) : -1;
  if (found < 0 || compact.indexOf(needle, found + 1) >= 0) return segment;
  const at = positions[found];
  const tail = positions[found + needle.length - 1] + 1;
  const start = Math.max(0, at - 2500);
  const end = Math.min(text.length, tail + 2000);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

/** 只检查实际画面与声音，不把 missing 中提到未采用的资产当成串场。 */
export function unsupportedSplitAssets(payload, excludedNames) {
  const data = payload && typeof payload === 'object' ? payload : {};
  const fields = [data.title, data.carryIn, data.carryOut, data.soundscape, data.overallSoundscape, data.music];
  for (const shot of Array.isArray(data.shots) ? data.shots : []) {
    if (!shot || typeof shot !== 'object') continue;
    fields.push(shot.action, shot.description, shot.dialogue, shot.sfx, shot.sound);
    for (const names of [shot.cast, shot.assets]) {
      if (Array.isArray(names)) fields.push(...names);
    }
  }
  const text = fields.filter((field) => typeof field === 'string').join('\n').normalize('NFKC').toLowerCase();
  return excludedNames.filter((name) => text.includes(name.normalize('NFKC').toLowerCase()));
}
