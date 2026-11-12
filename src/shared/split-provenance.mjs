import { validatePriorReferences } from './split-context.mjs';
import { normalizeStoryBeats, validateStoryGrouping } from './story-grouping.mjs';
import { unsupportedSplitAssets } from './split-grounding.mjs';
// 不依赖 Electron：来源映射、事实计划和写入约束在所有入口复用。
const heading = /^(?:第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇]|【\s*场景\s*\d+\s*】)/;
const separator = /^(?:[-—–_*=]\s*){3,}$/;
const compact = (text) => String(text ?? '').replace(/\s+/g, '');
const letters = (text) => String(text ?? '').replace(/[^\p{L}\p{N}]/gu, '');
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

export function validateFactPlan(plan, blocks, spans, assets = [], priorContext) {
  const messages = [...validateStoryGrouping(plan, blocks, spans), ...validatePriorReferences(plan, priorContext)];
  const spanMap = new Map(spans.map((span) => [span.id, span]));
  const sceneMap = new Map(plan.scenes.map((scene) => [scene.id, scene]));
  const entityMap = new Map(plan.entities.map((entity) => [entity.id, entity]));
  if (!plan.scenes.length || sceneMap.size !== plan.scenes.length || entityMap.size !== plan.entities.length) messages.push('场景或实体身份为空或重复');
  const evidence = (ids, label) => {
    if (!ids.length || ids.some((id) => !spanMap.has(id))) messages.push(label + '缺少有效的原文依据');
    return compact(ids.map((id) => spanMap.get(id)?.text ?? '').join('\n'));
  };
  for (const scene of plan.scenes) {
    const source = evidence(scene.sourceSpanIds, '场景 ' + scene.id);
    if (!/^[\w-]{1,80}$/.test(scene.id)) messages.push('场景身份格式不合法');
    if (scene.entityId && (!entityMap.has(scene.entityId) || entityMap.get(scene.entityId).type !== 'scene')) messages.push('场景的视觉实体引用无效');
    const place = entityMap.get(scene.entityId);
    if (scene.location && place && ![place.name, ...place.aliases].some((name) => compact(name) === compact(scene.location))) messages.push('场景地点与对应的故事实体称呼不同，请在场景栏统一修改');
    if (scene.status !== 'user') {
      if (scene.location && !scene.inheritedFrom?.location && !source.includes(compact(scene.location))) messages.push('地点“' + scene.location + '”没有对应原文，请保留原文称呼或由用户指定');
      if (scene.time && !scene.inheritedFrom?.time && !source.includes(compact(scene.time))) messages.push('时间“' + scene.time + '”没有对应原文，请保留原文称呼或由用户指定');
    }
  }
  for (const entity of plan.entities) {
    const source = evidence(entity.sourceSpanIds, '实体 ' + entity.name);
    if (!/^[\w-]{1,80}$/.test(entity.id) || !entity.name || !['character', 'scene', 'prop'].includes(entity.type)) messages.push('人物或资产实体格式不合法');
    if (!entity.userEdited && !entity.priorFactIds?.length && [entity.name, ...entity.aliases].some((name) => !source.includes(compact(name)))) messages.push('实体“' + entity.name + '”或别名没有对应原文');
    if (entity.assetId) {
      const asset = assets.find((item) => item.id === entity.assetId);
      if (!asset || !asset.versionId || asset.type !== entity.type) messages.push('实体“' + entity.name + '”的资产绑定无效或尚无造型版本');
    }
  }
  if (plan.blocks.length !== blocks.length || new Set(plan.blocks.map((block) => block.index)).size !== blocks.length) messages.push('剧情规划遗漏或重复了原文段落');
  for (const block of blocks) {
    const facts = plan.blocks.find((item) => item.index === block.index);
    if (!facts || !facts.sceneIds.length || !facts.events.length) { messages.push('第 ' + block.index + ' 段缺少场景或事件'); continue; }
    if (facts.sceneIds.some((id) => !sceneMap.has(id)) || facts.entityIds.some((id) => !entityMap.has(id))) messages.push('第 ' + block.index + ' 段引用了不存在的场景或人物');
    if (facts.sceneIds.some((id) => { const scene = sceneMap.get(id); return scene?.location && scene.entityId && !facts.entityIds.includes(scene.entityId); })) messages.push('第 ' + block.index + ' 段未包含场景对应的出场对象');
  }
  return [...new Set(messages)];
}

export function validateSplitCoverage(items, blocks, snapshotId, options = {}) {
  const allowPartial = options.allowPartial === true;
  if (!snapshotId || !items.length || (!allowPartial && items.length !== blocks.length)) fail('这次分镜没有覆盖全部原文，请先补齐失败或待生成的段落');
  const blockIndexes = new Set(blocks.map((block) => block.index));
  const seen = new Set();
  let previous = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const expected = allowPartial ? item.sourceIndex : blocks[index].index;
    if (item.snapshotId !== snapshotId || item.sourceIndex !== expected || !blockIndexes.has(item.sourceIndex) || item.sourceIndex <= previous || seen.has(item.sourceIndex)) fail('分镜来源或顺序与已确认的规划不一致，请重新核对');
    seen.add(item.sourceIndex);
    previous = item.sourceIndex;
  }
}

/** 标识检查是确定性防线；不宣称它能代替人对自由文本的判断。 */
export function validatePlannedDraft(draft, facts, block, plan, assets) {
  const errors = [];
  if (!Array.isArray(draft.shots) || !draft.shots.length) return ['这一段缺少镜头'];
  const allowedAssetIds = new Set(plan.entities.filter((entity) => facts.entityIds.includes(entity.id)).map((entity) => entity.assetId));
  const storyWords = [block.text, ...plan.entities.filter((entity) => facts.entityIds.includes(entity.id)).flatMap((entity) => [entity.name, ...entity.aliases])].join('\n').normalize('NFKC').toLowerCase();
  const excludedNames = assets.filter((asset) => !allowedAssetIds.has(asset.id) && !storyWords.includes(asset.name.normalize('NFKC').toLowerCase())).map((asset) => asset.name);
  const unrelated = unsupportedSplitAssets(draft, excludedNames);
  if (unrelated.length) errors.push('生成内容引用了本段原文和规划以外的资产：' + unrelated.join('、'));
  const expectedIds = new Set(facts.entityIds);
  const used = new Set();
  const usedEntities = new Set();
  const usedScenes = new Set();
  let lastScene = -1, lastBeatStart = -1, lastBeatEnd = -1;
  for (const [index, shot] of draft.shots.entries()) {
    const label = '第 ' + (index + 1) + ' 镜';
    if (!facts.sceneIds.includes(shot.sceneId)) errors.push(label + '的场景不属于已确认的本段');
    const sceneIndex = facts.sceneIds.indexOf(shot.sceneId);
    if (sceneIndex >= 0 && sceneIndex < lastScene) errors.push(label + '的转场顺序与已确认的规划不同');
    lastScene = Math.max(lastScene, sceneIndex);
    usedScenes.add(shot.sceneId);
    const scene = plan.scenes.find((item) => item.id === shot.sceneId);
    if (scene?.location && scene.entityId && !(shot.entityIds ?? []).includes(scene.entityId)) errors.push(label + '没有引用本镜场景的视觉实体');
    for (const id of shot.entityIds ?? []) usedEntities.add(id);
    if (!Array.isArray(shot.entityIds) || shot.entityIds.some((id) => !expectedIds.has(id))) errors.push(label + '的出场实体不属于已确认的本段');
    if (!Array.isArray(shot.sourceSpanIds) || !shot.sourceSpanIds.length || shot.sourceSpanIds.some((id) => !block.sourceSpanIds.includes(id))) errors.push(label + '缺少属于本段的原文依据');
    for (const id of shot.sourceSpanIds ?? []) used.add(id);
    if (facts.beatIds) {
      if (!Array.isArray(shot.beatIds) || !shot.beatIds.length || shot.beatIds.some(id => !facts.beatIds.includes(id))) errors.push(label + '缺少属于本段的事件依据');
      const positions = (shot.beatIds ?? []).map(id => facts.beatIds.indexOf(id));
      if (positions.length && positions.every(position => position >= 0)) {
        const first = Math.min(...positions), last = Math.max(...positions);
        if (first < lastBeatStart || last < lastBeatEnd || positions.some((position, i) => i > 0 && position < positions[i - 1])) errors.push(label + '的事件顺序与已确认规划不同');
        lastBeatStart = Math.max(lastBeatStart, first); lastBeatEnd = Math.max(lastBeatEnd, last);
      }
      for (const id of shot.beatIds ?? []) {
        const beat = plan.beats?.find(item => item.id === id);
        if (beat && (beat.sceneId !== shot.sceneId || !beat.sourceSpanIds.some(spanId => shot.sourceSpanIds?.includes(spanId)))) errors.push(label + '的事件、场景和原文依据不一致');
      }
    }
    const allowedNames = new Set((shot.entityIds ?? []).map((id) => {
      const entity = plan.entities.find((item) => item.id === id);
      return assets.find((asset) => asset.id === entity?.assetId)?.name;
    }).filter(Boolean));
    if ((shot.cast ?? []).some((name) => !allowedNames.has(name))) errors.push(label + '使用了未经本段实体绑定的资产');
  }
  if (facts.beatIds?.some(id => !draft.shots.some(shot => shot.beatIds?.includes(id)))) errors.push('本段有已确认事件未被任何镜头承载');
  if (block.sourceSpanIds.some((id) => !used.has(id))) errors.push('本段有原文片段未被任何镜头引用，请核对是否漏掉事件');
  if (facts.entityIds.some((id) => !usedEntities.has(id))) errors.push('本段有已确认的出场对象未被任何镜头引用');
  if (facts.sceneIds.some((id) => !usedScenes.has(id))) errors.push('本段有已确认的场景未被任何镜头承载');
  return [...new Set(errors)];
}

export function assertSplitSourceFresh(snapshot, episode) {
  const source = episode.screenplay_text.trim() ? 'screenplay' : 'novel';
  const text = source === 'screenplay' ? episode.screenplay_text : episode.script_text;
  // 保留精确文本比较：原文坐标属于当次快照，不能贴到后来改过的文本上。
  if (source !== snapshot.source || text !== snapshot.sourceText || episode.aspect_ratio !== snapshot.aspect) fail('原文、来源或画幅已改变，这份规划已过期，请重新分析后生成');
}
