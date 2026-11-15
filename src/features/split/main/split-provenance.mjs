import { validatePriorReferences } from './prior-context-read.mjs';
import { normalizeStoryBeats } from './story-grouping.mjs';
import { unsupportedSplitAssets } from './split-grounding.mjs';
// 不依赖 Electron：来源映射、事实计划和写入约束在所有入口复用。
const heading = /^(?:第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇]|【\s*场景\s*\d+\s*】)/;
const separator = /^(?:[-—–_*=]\s*){3,}$/;
const compact = (text) => String(text ?? '').replace(/\s+/g, '');
const letters = (text) => String(text ?? '').replace(/[^\p{L}\p{N}]/gu, '');
// 一个场景只能是一个地点。剧本标题常写「A/B - 外/内」，整串照抄会变成一个资产名，
// 补抽出来的场景图就把两个地方揉在一张里。只认并列符号：「和平路」这类地名不能误伤。
const parallelPlaces = /[\/／、|｜&＆+＋]/;
const strings = (value) => Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))] : [];
const textOrNull = (value, max = 500) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
const fail = (message) => { throw new Error(message); };

/** 不用模糊检索定位重复句：按切块顺序消费原文的文字与数字，保留原句和字符坐标。 */
export function mapSplitSources(source, blocks) {
  const lines = [...String(source).matchAll(/[^\r\n]+/g)].map((match) => ({
    start: match.index, end: match.index + match[0].length, text: match[0],
  })).filter((line) => line.text.trim() && !separator.test(line.text.trim()));
  const body = lines.filter((line) => !heading.test(line.text.trim()));
  const positions = [];
  let corpus = '';
  for (const line of body) {
    for (const match of source.slice(line.start, line.end).matchAll(/[\p{L}\p{N}]/gu)) {
      corpus += match[0];
      for (let offset = 0; offset < match[0].length; offset += 1) positions.push(line.start + match.index + offset);
    }
  }
  const spans = lines.filter((line) => heading.test(line.text.trim())).map((line, index) => ({ ...line, id: 'heading_' + (index + 1), kind: 'heading' }));
  let cursor = 0;
  const mapped = blocks.map((block, index) => {
    if (block.index !== index + 1) fail('原文段落序号不连续');
    const needle = letters(block.text.split('\n').filter((line) => !heading.test(line.trim()) && !separator.test(line.trim())).join('\n'));
    if (!needle || corpus.slice(cursor, cursor + needle.length) !== needle) fail('第 ' + block.index + ' 段与原文位置不一致，请重新规划');
    const start = cursor === 0 ? body[0].start : positions[cursor];
    const end = positions[cursor + needle.length] ?? source.length;
    const ids = [];
    for (const line of body) {
      const left = Math.max(start, line.start);
      const right = Math.min(end, line.end);
      if (left >= right || !source.slice(left, right).trim()) continue;
      const id = 'source_' + block.index + '_' + (ids.length + 1);
      spans.push({ id, start: left, end: right, text: source.slice(left, right), kind: 'body' });
      ids.push(id);
    }
    cursor += needle.length;
    return { ...block, sourceSpanIds: ids };
  });
  if (cursor !== corpus.length) fail('拆分计划没有覆盖全部原文，请重新规划');
  return { spans: spans.sort((a, b) => a.start - b.start), blocks: mapped };
}

export function normalizeFactPlan(raw) {
  if (!raw || !Array.isArray(raw.scenes) || !Array.isArray(raw.entities) || (!Array.isArray(raw.blocks) && !Array.isArray(raw.beats))) fail('剧情规划缺少 scenes / entities / blocks');
  return {
    ...(raw.beats === undefined ? {} : { beats: normalizeStoryBeats(raw.beats) }),
    scenes: raw.scenes.map((scene) => ({
      ...(scene?.inheritedFrom === undefined ? {} : { inheritedFrom: Object.fromEntries(Object.entries(scene.inheritedFrom ?? {}).map(([field, id]) => [field, textOrNull(id, 80) ?? ''])) }),
      id: textOrNull(scene?.id, 80) ?? '', entityId: textOrNull(scene?.entityId, 80) ?? undefined, location: textOrNull(scene?.location, 100), time: textOrNull(scene?.time, 100),
      sourceSpanIds: strings(scene?.sourceSpanIds), status: ['source', 'inherited', 'unknown'].includes(scene?.status) ? scene.status : 'unknown',
    })),
    entities: raw.entities.map((entity) => ({
      ...(entity?.priorFactIds === undefined ? {} : { priorFactIds: strings(entity.priorFactIds) }),
      id: textOrNull(entity?.id, 80) ?? '', name: textOrNull(entity?.name, 100) ?? '', aliases: strings(entity?.aliases),
      type: entity?.type, sourceSpanIds: strings(entity?.sourceSpanIds), assetId: null,
    })),
    blocks: (raw.blocks ?? []).map((block) => ({
      ...(block?.beatIds === undefined ? {} : { beatIds: strings(block.beatIds) }),
      index: Number(block?.index), sceneIds: strings(block?.sceneIds), entityIds: strings(block?.entityIds),
      events: Array.isArray(block?.events) ? block.events.filter(text => typeof text === 'string' && text.trim()).map(text => text.trim().slice(0, 600)) : [], openingState: textOrNull(block?.openingState), closingState: textOrNull(block?.closingState),
    })),
  };
}

/**
 * 模型偶尔能识别正确事实，却漏掉包含该事实的来源编号。
 * 只从同场景/同实体已经归属的事件片段中补齐精确文字依据，绝不跨场景借证据。
 */
export function repairFactEvidence(plan, spans) {
  if (!plan?.beats?.length) return plan;
  const spanMap = new Map(spans.map((span) => [span.id, span]));
  const order = new Map(spans.map((span, index) => [span.id, index]));
  const sceneCandidates = new Map();
  const entityCandidates = new Map();
  const addCandidates = (map, key, ids) => {
    if (!key) return;
    const values = map.get(key) ?? new Set();
    for (const id of ids) if (spanMap.has(id)) values.add(id);
    map.set(key, values);
  };
  for (const beat of plan.beats) {
    addCandidates(sceneCandidates, beat.sceneId, beat.sourceSpanIds);
    for (const id of beat.entityIds) addCandidates(entityCandidates, id, beat.sourceSpanIds);
  }
  const appendExact = (current, value, candidates) => {
    const needle = compact(value);
    if (!needle) return current;
    const existing = compact(current.map((id) => spanMap.get(id)?.text ?? '').join('\n'));
    if (existing.includes(needle)) return current;
    const matches = [...(candidates ?? [])].filter((id) => compact(spanMap.get(id)?.text).includes(needle));
    if (!matches.length) return current;
    return [...new Set([...current, ...matches])].sort((left, right) => (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER));
  };
  // 剧本稿的地点与时间通常只写在【场景N】标题里，标题不进事件，但要作为场景依据。
  const withSceneHeadings = (ids) => {
    const sorted = [...ids].filter((id) => order.has(id)).sort((left, right) => order.get(left) - order.get(right));
    if (!sorted.length) return ids;
    const extra = [];
    for (let index = order.get(sorted[0]) - 1; index >= 0 && spans[index]?.kind === 'heading'; index -= 1) extra.push(spans[index].id);
    return extra.length ? new Set([...ids, ...extra]) : ids;
  };
  for (const scene of plan.scenes) {
    const base = sceneCandidates.get(scene.id);
    const candidates = base ? withSceneHeadings(base) : undefined;
    for (const field of ['location', 'time']) {
      if (!scene.inheritedFrom?.[field]) scene.sourceSpanIds = appendExact(scene.sourceSpanIds, scene[field], candidates);
    }
    if (scene.entityId) addCandidates(entityCandidates, scene.entityId, scene.sourceSpanIds);
  }
  for (const entity of plan.entities) {
    if (entity.priorFactIds?.length) continue;
    const candidates = entityCandidates.get(entity.id);
    for (const name of [entity.name, ...entity.aliases]) entity.sourceSpanIds = appendExact(entity.sourceSpanIds, name, candidates);
  }
  return plan;
}

/** 用户在规划页的编辑单独记录；模型不能给自己签署用户修订。 */
export function markFactEdits(base, edited) {
  const next = normalizeFactPlan(edited);
  if (base.beats && JSON.stringify(next.beats) !== JSON.stringify(normalizeStoryBeats(base.beats))) fail('事件身份或原文依据发生变化，请重新分析剧情');
  if (next.scenes.length !== base.scenes.length || next.entities.length !== base.entities.length) fail('场景或实体数量发生变化，请重新分析剧情');
  for (const scene of next.scenes) {
    const prior = base.scenes.find((item) => item.id === scene.id);
    if (!prior) fail('场景身份发生变化，请重新分析剧情');
    scene.entityId = prior.entityId;
    if (prior.inheritedFrom) {
      scene.inheritedFrom = { ...prior.inheritedFrom };
      for (const field of ['location', 'time']) if (scene[field] !== prior[field]) delete scene.inheritedFrom[field];
    } else delete scene.inheritedFrom;
    if (scene.location !== prior.location || scene.time !== prior.time) scene.status = 'user';
    else scene.status = prior.status;
  }
  for (const entity of next.entities) {
    const prior = base.entities.find((item) => item.id === entity.id);
    if (!prior) fail('人物身份发生变化，请重新分析剧情');
    const input = edited.entities.find((item) => item.id === entity.id);
    entity.assetId = input?.assetId || null;
    if (prior.priorFactIds && entity.name === prior.name && JSON.stringify(entity.aliases) === JSON.stringify(prior.aliases) && next.scenes.some(scene => scene.entityId === entity.id && prior.priorFactIds.includes(scene.inheritedFrom?.location))) entity.priorFactIds = [...prior.priorFactIds];
    else delete entity.priorFactIds;
    entity.userEdited = entity.name !== prior.name || JSON.stringify(entity.aliases) !== JSON.stringify(prior.aliases) || Boolean(prior.priorFactIds?.length && !entity.priorFactIds?.length);
  }
  for (const block of next.blocks) {
    const prior = base.blocks.find((item) => item.index === block.index);
    block.userEdited = ['index', 'sceneIds', 'entityIds', 'beatIds', 'events', 'openingState', 'closingState'].some(key => JSON.stringify(block[key] ?? null) !== JSON.stringify(prior?.[key] ?? null));
  }
  return next;
}


export function assertSplitSourceFresh(snapshot, episode) {
  const source = episode.screenplay_text.trim() ? 'screenplay' : 'novel';
  const text = source === 'screenplay' ? episode.screenplay_text : episode.script_text;
  // 保留精确文本比较：原文坐标属于当次快照，不能贴到后来改过的文本上。
  if (source !== snapshot.source || text !== snapshot.sourceText || episode.aspect_ratio !== snapshot.aspect) fail('原文、来源或画幅已改变，这份规划已过期，请重新分析后生成');
}
