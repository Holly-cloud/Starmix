// 分类细节与事实/设计分层，参考 COCO-46（2026-11-07 本轮功能请求授权）。
export const ASSET_PROMPT_DIMENSIONS = {
  character: { identity: '身份与整体轮廓', head: '面部与识别结构', hair: '发型与外被', costume: '服装与附属结构', material: '材质与配色', signature: '独有辨识点' },
  prop: { shape: '完整形制与轮廓', structure: '部件与连接结构', material: '材质与制作工艺', surface: '表面与使用状态', scale: '尺度与使用方式', signature: '独有辨识点' },
  scene: { layout: '空间身份与布局', landmarks: '固定视觉锚点', material: '墙地与陈设材质', light: '时段与光线关系', paths: '出入口与走位路径', signature: '空间辨识点' },
};

/** 只取出现本资产名字附近的上下文；保留偏移，不拿开篇代替当前资产。 */
export function assetEvidenceExcerpts(text, name, quote = '', limit = 6) {
  const intervals = [];
  for (const term of [name, quote].filter(Boolean)) {
    let cursor = 0;
    while (cursor < text.length && intervals.length < 30) {
      const at = text.indexOf(term, cursor);
      if (at < 0) break;
      const start = Math.max(0, at - 160), end = Math.min(text.length, at + term.length + 280);
      intervals.push({ start, end }); cursor = at + term.length;
    }
  }
  const merged = [];
  for (const item of intervals.sort((a, b) => a.start - b.start)) {
    const prev = merged.at(-1);
    if (prev && item.start <= prev.end && Math.max(prev.end, item.end) - prev.start <= 1000) prev.end = Math.max(prev.end, item.end);
    else if (!prev || item.start >= prev.end) merged.push({ ...item });
  }
  return merged.slice(0, limit).map((item, index) => ({ id: `source_${index + 1}`, kind: 'excerpt', label: '原文附近片段', text: text.slice(item.start, item.end), ...item }));
}

export function normalizeAssetPromptResult(payload, type, evidence, allowDesign = false) {
  const dimensions = ASSET_PROMPT_DIMENSIONS[type];
  if (!dimensions || !payload || typeof payload !== 'object') throw new Error('视觉细节草稿格式无效');
  if (!Array.isArray(payload.details) || !Array.isArray(payload.designs) || !Array.isArray(payload.unresolved)) throw new Error('草稿缺少事实细节、美术建议或待补信息');
  if (!allowDesign && payload.designs.length) throw new Error('本次未允许美术补全，模型却返回了新增设计，请核对后重试');
  const evidenceIds = new Set(evidence.map(item => item.id));
  const clean = (value, field, max = 1800) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${field}为空或过长`);
    return value.trim();
  };
  const parse = (items, proposed) => {
    if (items.length > 12) throw new Error('草稿细节过多，请按视觉维度组织');
    return items.map((item, index) => {
      if (!item || typeof item !== 'object' || !Object.hasOwn(dimensions, item.dimension)) throw new Error('草稿包含不适用的视觉维度');
      const description = clean(item.description, '细节描述');
      if (/^(?:高级|精致|细节丰富|高质量|高清|电影感|high quality|detailed)[，,、\s]*$/i.test(description)) throw new Error('草稿只返回了空泛质量词，缺少资产专属细节');
      if (proposed) return { id: `design_${index + 1}`, dimension: item.dimension, label: dimensions[item.dimension], description, reason: clean(item.reason, '建议理由', 500) };
      if (!Array.isArray(item.evidenceIds) || !item.evidenceIds.length || item.evidenceIds.some(id => typeof id !== 'string' || !evidenceIds.has(id))) throw new Error('事实细节引用了不存在的依据，不能作为可核对草稿使用');
      return { id: `detail_${index + 1}`, dimension: item.dimension, label: dimensions[item.dimension], description, evidenceIds: [...new Set(item.evidenceIds)] };
    });
  };
  const details = parse(payload.details, false), designs = parse(payload.designs, true);
  if (!details.length) throw new Error('草稿没有保留任何已记录的视觉事实');
  const unresolved = payload.unresolved.slice(0, 12).map(text => clean(text, '待补信息', 500));
  const warnings = [];
  if (new Set(details.map(item => item.dimension)).size < 3) warnings.push('可核对的视觉维度较少；资料不足的部分已保留为待补信息，可选择生成美术建议后逐项确认。');
  return { details, designs, unresolved, warnings };
}

/** 美术建议只有在界面勾选后才进入可保存文本；不冒充剧本事实。 */
export function compileAssetPromptDraft(details, designs = []) {
  return [
    '【已记录的资产细节】',
    ...details.filter(item => item.description.trim()).map(item => `${item.label}：${item.description.trim()}`),
    ...(designs.length ? ['【经人工选择的美术设定（非原文事实）】', ...designs.filter(item => item.description.trim()).map(item => `${item.label}：${item.description.trim()}`)] : []),
    ...(designs.length ? ['上述美术设定仅补足外观表达，不得改变已记录的身份、物种、时代、关键结构、服装要求或空间布局。'] : []),
  ].join('\n');
}
