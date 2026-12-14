// 拆镜来源、身份和覆盖约束：纯逻辑回归，不访问用户数据库或模型。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeFactPlan, repairFactEvidence, markFactEdits, assertSplitSourceFresh } from '../main/plan/split-provenance.mjs';
import { validateFactPlan, validatePlannedDraft, validateSplitCoverage } from '../main/check/validate.mjs';
import { buildStorySources, regroupStory } from '../main/plan/story-grouping.mjs';

const source = '第8章 引气修炼\r\n隔天，陆景行到教室门口。\r\n“陆景行，进来。”\r\n陆景行走进教室。\r\n陆景行走进教室。';
const spans = buildStorySources(source);
const grouped = regroupStory(source, spans, {
  scenes: [{ id: 'scene_1' }], entities: [],
  beats: spans.filter(span => span.kind === 'body').map((span, index) => ({
    id: 'beat_' + index, sceneId: 'scene_1', kind: 'action', sourceSpanIds: [span.id], entityIds: [], event: span.text,
  })),
}, { durationTarget: 15, requestedCount: 2 });
// 以下身份/写入测试同时覆盖不含事件字段的历史规划。
const mapped = { spans, blocks: grouped.blocks };
const allIds = mapped.spans.filter(s => s.kind === 'body').map(s => s.id);
const makePlan = () => ({
  scenes: [{ id: 'scene_1', entityId: 'place_1', location: '教室', time: '隔天', sourceSpanIds: allIds, status: 'source' }],
  entities: [
    { id: 'person_1', name: '陆景行', aliases: [], type: 'character', sourceSpanIds: allIds, assetId: 'hero' },
    { id: 'place_1', name: '教室', aliases: [], type: 'scene', sourceSpanIds: allIds, assetId: null },
  ],
  blocks: mapped.blocks.map(b => ({ index: b.index, sceneIds: ['scene_1'], entityIds: ['person_1', 'place_1'], events: ['陆景行进入教室'], openingState: null, closingState: null })),
});
const assets = [{ id: 'hero', name: '陆景行', type: 'character', versionId: 'hero_v1', versionHash: 'hash', description: '学生' }, { id: 'village', name: '上塘村', type: 'scene', versionId: 'village_v1', versionHash: 'old', description: '旧村庄' }, { id: 'phone', name: '手机', type: 'prop', versionId: 'phone_v1', versionHash: 'hash', description: '黑色手机' }];
const makeDraft = (plan = makePlan(), block = mapped.blocks[0]) => ({ shots: [{ sceneId: 'scene_1', entityIds: ['person_1', 'place_1'], sourceSpanIds: block.sourceSpanIds, cast: ['陆景行'] }] });

test('原文坐标准确、重复句按顺序消费，所有正文文字都有且仅有一份来源', () => {
  let previous = -1;
  const spans = mapped.spans.filter(s => s.kind === 'body');
  for (const span of spans) {
    assert.equal(span.text, source.slice(span.start, span.end));
    assert.ok(span.start >= previous);
    previous = span.end;
  }
  const letters = t => t.replace(/[^\p{L}\p{N}]/gu, '');
  assert.equal(letters(spans.map(s => s.text).join('')), letters(source.split('\r\n').slice(1).join('')));
  assert.equal(new Set(allIds).size, allIds.length);
});

test('书名行、分隔线、标点独立行和超长句均保留有效原句', () => {
  for (const raw of ['第一章 开始\n\n“他进门。”\n”\n---\n他坐下。', '“𠀀走进教室。”\n他坐下。', '他'.repeat(900) + '。\n她'.repeat(70) + '。']) {
    const result = { spans: buildStorySources(raw) };
    for (const span of result.spans) assert.equal(span.text, raw.slice(span.start, span.end));
    assert.ok(result.spans.filter(s => s.kind === 'body')[0].text.startsWith(raw.startsWith('第一章') ? '“' : raw[0]));
  }
});

test('剧本场景标题只登记原文中实际存在的两份来源', () => {
  const raw = '【场景1】教室 日 内\n陆景行走进教室。\n陆景行：老师好。\n' + '陆景行坐下，翻开书本。\n'.repeat(20) + '【场景2】走廊 日 外\n陆景行走出教室。';
  const result = { spans: buildStorySources(raw) };
  assert.equal(result.spans.filter(s => s.kind === 'heading').length, 2);
});

test('剧本地点与时间只写在场景标题里时，自动把标题补进场景依据', () => {
  const raw = '【场景1】苏家大宅苏柚卧室 · 日 · 内\n苏柚坐在床边。\n【场景2】B大女生宿舍 · 次日晨 · 内\n苏柚戴上耳机。';
  const spans = buildStorySources(raw);
  const body = spans.filter(span => span.kind === 'body');
  const headings = spans.filter(span => span.kind === 'heading');
  const beats = body.map((span, index) => ({ id: 'beat_' + (index + 1), sceneId: 'scene_' + (index + 1), kind: 'action', sourceSpanIds: [span.id], entityIds: ['place_' + (index + 1)], event: span.text, openingState: null, closingState: null }));
  const blocks = body.map((span, index) => ({ index: index + 1, text: span.text, sourceSpanIds: [span.id], beatIds: ['beat_' + (index + 1)], chars: span.text.length, estimateMs: 3000, preview: span.text }));
  const plan = {
    scenes: [
      { id: 'scene_1', entityId: 'place_1', location: '苏家大宅苏柚卧室', time: '日', sourceSpanIds: [body[0].id], status: 'source' },
      { id: 'scene_2', entityId: 'place_2', location: 'B大女生宿舍', time: '次日晨', sourceSpanIds: [body[1].id], status: 'source' },
    ],
    entities: [
      { id: 'place_1', name: '苏家大宅苏柚卧室', aliases: [], type: 'scene', sourceSpanIds: [body[0].id] },
      { id: 'place_2', name: 'B大女生宿舍', aliases: [], type: 'scene', sourceSpanIds: [body[1].id] },
    ],
    beats,
    blocks: blocks.map(block => ({ index: block.index, beatIds: block.beatIds, sceneIds: ['scene_' + block.index], entityIds: ['place_' + block.index], events: [block.text], openingState: null, closingState: null })),
  };
  const repaired = repairFactEvidence(plan, spans);
  assert.deepEqual(validateFactPlan(repaired, blocks, spans), []);
  assert.ok(repaired.scenes[0].sourceSpanIds.includes(headings[0].id));
  assert.ok(repaired.scenes[1].sourceSpanIds.includes(headings[1].id));
  assert.ok(!repaired.scenes[0].sourceSpanIds.includes(headings[1].id));
});

const parallelSource = '【场景1】B大校门外出租车/机场登机口 · 晨 · 外/内\n苏柚拽开出租车后门钻进去。\n苏柚冲过安检闸口，直奔登机廊桥。';
const parallelSpans = buildStorySources(parallelSource);
// 一组 = 一个连续时空。合并写法只给一组，正确写法按正文转场给两组。
const makeParallelPlan = (groups) => {
  const scenes = [], entities = [], beats = [], blocks = [];
  groups.forEach((group, index) => {
    const n = index + 1;
    scenes.push({ id: 'scene_' + n, entityId: 'place_' + n, location: group.location, time: '晨', sourceSpanIds: ['heading_1', ...group.spanIds], status: 'source' });
    entities.push({ id: 'place_' + n, name: group.location, aliases: [], type: 'scene', sourceSpanIds: ['heading_1'] });
    beats.push({ id: 'beat_' + n, sceneId: 'scene_' + n, kind: 'action', sourceSpanIds: group.spanIds, entityIds: ['place_' + n], event: group.event, openingState: null, closingState: null });
    blocks.push({ index: n, text: group.spanIds.map(id => parallelSpans.find(span => span.id === id).text).join('\n'), sourceSpanIds: group.spanIds, beatIds: ['beat_' + n], chars: 10, estimateMs: 3000, preview: group.event });
  });
  return {
    plan: { scenes, entities, beats, blocks: blocks.map(block => ({ index: block.index, beatIds: block.beatIds, sceneIds: ['scene_' + block.index], entityIds: ['place_' + block.index], events: [block.preview], openingState: null, closingState: null })) },
    blocks,
  };
};

test('标题并列多个地点时整串照抄会被拒绝，即使地点逐字来自原文', () => {
  const { plan, blocks } = makeParallelPlan([{ location: 'B大校门外出租车/机场登机口', spanIds: ['source_2', 'source_3', 'source_4'], event: '苏柚上车后奔向登机廊桥' }]);
  const errors = validateFactPlan(plan, blocks, parallelSpans);
  assert.ok(errors.some(error => error.includes('并列了多个地点')), errors.join('；'));
});

test('按连续时空拆成两个单一地点场景后通过', () => {
  const { plan, blocks } = makeParallelPlan([
    { location: 'B大校门外出租车', spanIds: ['source_2'], event: '苏柚拽开出租车后门钻进去' },
    { location: '机场登机口', spanIds: ['source_3', 'source_4'], event: '苏柚冲过安检闸口直奔登机廊桥' },
  ]);
  assert.deepEqual(validateFactPlan(repairFactEvidence(plan, parallelSpans), blocks, parallelSpans), []);
});

test('含「与」的正常地名不被误判为并列地点', () => {
  const raw = '【场景1】和平路与解放路交叉口 · 日 · 外\n陆景行站在路口。';
  const spans = buildStorySources(raw), body = spans.filter(span => span.kind === 'body');
  const place = '和平路与解放路交叉口';
  const plan = {
    scenes: [{ id: 'scene_1', entityId: 'place_1', location: place, time: '日', sourceSpanIds: spans.map(span => span.id), status: 'source' }],
    entities: [{ id: 'place_1', name: place, aliases: [], type: 'scene', sourceSpanIds: ['heading_1'] }],
    beats: [{ id: 'beat_1', sceneId: 'scene_1', kind: 'action', sourceSpanIds: body.map(span => span.id), entityIds: ['place_1'], event: '陆景行站在路口', openingState: null, closingState: null }],
    blocks: [{ index: 1, beatIds: ['beat_1'], sceneIds: ['scene_1'], entityIds: ['place_1'], events: ['陆景行站在路口'], openingState: null, closingState: null }],
  };
  const blocks = [{ index: 1, text: body.map(span => span.text).join('\n'), sourceSpanIds: body.map(span => span.id), beatIds: ['beat_1'], chars: 10, estimateMs: 3000, preview: '陆景行站在路口' }];
  assert.deepEqual(validateFactPlan(plan, blocks, spans), []);
});

test('教室无资产仍是教室；不被旧村庄绑定，合法计划可通过', () => {
  assert.deepEqual(validateFactPlan(makePlan(), mapped.blocks, mapped.spans, assets), []);
  assert.equal(makePlan().entities[1].assetId, null);
});

test('模型不能用 user 状态绕过出处，也不能签署资产绑定', () => {
  const raw = makePlan(); raw.scenes[0].status = 'user'; raw.entities[0].userEdited = true;
  const plan = normalizeFactPlan(raw);
  assert.equal(plan.scenes[0].status, 'unknown');
  assert.equal(plan.entities[0].assetId, null);
  assert.equal(plan.entities[0].userEdited, undefined);
  plan.scenes[0].location = '上塘村';
  assert.ok(validateFactPlan(plan, mapped.blocks, mapped.spans).some(e => e.includes('上塘村')));
});

test('错误来源、凭空别名、错误类型或无版本资产都会拒绝', () => {
  for (const mutate of [p => p.scenes[0].sourceSpanIds = ['fake'], p => p.entities[0].aliases = ['二虎'], p => p.entities[0].assetId = 'village', p => p.entities[0].assetId = 'unknown', p => p.scenes[0].entityId = 'person_1', p => p.blocks[0].entityIds = ['person_1'], p => p.blocks.pop(), p => p.blocks[0].events = []]) {
    const plan = makePlan(); mutate(plan);
    assert.ok(validateFactPlan(plan, mapped.blocks, mapped.spans, assets).length);
  }
  assert.ok(validateFactPlan(makePlan(), mapped.blocks, mapped.spans, [{ ...assets[0], versionId: null }]).length);
});

test('用户真实修订单独标记，原有身份与证据不能被伪造删除', () => {
  const base = makePlan(), edited = structuredClone(base);
  edited.scenes[0].location = '用户确认的教室';
  edited.entities[1].name = '用户确认的教室';
  edited.entities[0].aliases = ['小陆'];
  edited.entities[0].assetId = 'hero';
  const plan = markFactEdits(base, edited);
  assert.equal(plan.scenes[0].status, 'user');
  assert.equal(plan.entities[0].userEdited, true);
  assert.equal(plan.entities[0].assetId, 'hero');
  assert.deepEqual(validateFactPlan(plan, mapped.blocks, mapped.spans, assets), []);
  edited.entities.pop(); assert.throws(() => markFactEdits(base, edited));
});

test('未知地点可保留空值，不能被要求选用无关场景', () => {
  const plan = makePlan(); plan.scenes[0].location = null; plan.scenes[0].time = null; plan.scenes[0].status = 'unknown';
  assert.deepEqual(validateFactPlan(plan, mapped.blocks, mapped.spans, assets), []);
});

test('模型识别到同场景地点但漏绑坐标时自动补齐，且同步地点实体依据', () => {
  const raw = '陆景行走出教室。随后跟着人流快步走向食坊。';
  const spans = buildStorySources(raw), body = spans.filter(span => span.kind === 'body');
  const food = body.find(span => span.text.includes('食坊'));
  const plan = normalizeFactPlan({
    scenes: [{ id: 'scene_food', entityId: 'place_food', location: '食坊', time: null, sourceSpanIds: [body[0].id], status: 'source' }],
    entities: [{ id: 'place_food', name: '食坊', aliases: [], type: 'scene', sourceSpanIds: [body[0].id] }],
    beats: body.map((span, index) => ({ id: 'beat_' + index, sceneId: 'scene_food', kind: 'action', sourceSpanIds: [span.id], entityIds: ['place_food'], event: span.text })),
  });
  repairFactEvidence(plan, spans);
  assert.ok(food);
  assert.ok(plan.scenes[0].sourceSpanIds.includes(food.id));
  assert.ok(plan.entities[0].sourceSpanIds.includes(food.id));
});

test('证据补齐不能从其他场景借用同名地点', () => {
  const raw = '陆景行留在教室。随后李俞文来到食坊。';
  const spans = buildStorySources(raw), body = spans.filter(span => span.kind === 'body');
  const food = body.find(span => span.text.includes('食坊'));
  const plan = normalizeFactPlan({
    scenes: [
      { id: 'scene_classroom', location: '食坊', time: null, sourceSpanIds: [body[0].id], status: 'source' },
      { id: 'scene_food', location: '食坊', time: null, sourceSpanIds: [food.id], status: 'source' },
    ],
    entities: [],
    beats: [
      { id: 'beat_1', sceneId: 'scene_classroom', kind: 'action', sourceSpanIds: [body[0].id], entityIds: [], event: body[0].text },
      { id: 'beat_2', sceneId: 'scene_food', kind: 'action', sourceSpanIds: [food.id], entityIds: [], event: food.text },
    ],
  });
  repairFactEvidence(plan, spans);
  assert.ok(food);
  assert.ok(!plan.scenes[0].sourceSpanIds.includes(food.id));
  assert.ok(plan.scenes[1].sourceSpanIds.includes(food.id));
});

test('写入拒绝缺段、重段、换序及不同快照', () => {
  const items = mapped.blocks.map(b => ({ snapshotId: 'snapshot', sourceIndex: b.index }));
  validateSplitCoverage(items, mapped.blocks, 'snapshot');
  assert.throws(() => validateSplitCoverage(items.slice(1), mapped.blocks, 'snapshot'));
  assert.throws(() => validateSplitCoverage(items.map(i => ({ ...i, sourceIndex: 1 })), mapped.blocks, 'snapshot'));
  assert.throws(() => validateSplitCoverage(items.toReversed(), mapped.blocks, 'snapshot'));
  assert.throws(() => validateSplitCoverage(items, mapped.blocks, 'another'));
});

test('每镜身份与本段依据合法且整体覆盖，才能通过', () => {
  const plan = makePlan(), block = mapped.blocks[0];
  assert.deepEqual(validatePlannedDraft(makeDraft(), plan.blocks[0], block, plan, assets), []);
  for (const mutate of [d => d.shots[0].sceneId = 'village', d => d.shots[0].entityIds.push('二虎'), d => d.shots[0].sourceSpanIds = ['source_other'], d => d.shots[0].sourceSpanIds = [], d => d.shots[0].cast = ['上塘村'], d => d.shots[0].entityIds = ['place_1'], d => d.shots[0].entityIds = ['person_1']]) {
    const draft = makeDraft(); mutate(draft);
    assert.ok(validatePlannedDraft(draft, plan.blocks[0], block, plan, assets).length);
  }
});

test('本段规划外的道具名写进画面描述不算串场，场景和人物仍然拦截', () => {
  const plan = makePlan(), block = mapped.blocks[0], shot = makeDraft().shots[0];
  const list = [...assets, { id: 'thug', name: '二虎', type: 'character', versionId: 'thug_v1', versionHash: 'hash', description: '混混' }];
  assert.deepEqual(validatePlannedDraft({ shots: [{ ...shot, action: '陆景行掏出手机看了一眼' }] }, plan.blocks[0], block, plan, list), []);
  assert.ok(validatePlannedDraft({ shots: [{ ...shot, action: '陆景行走进上塘村' }] }, plan.blocks[0], block, plan, list).some((error) => error.includes('规划以外的资产')));
  assert.ok(validatePlannedDraft({ shots: [{ ...shot, action: '二虎冲过来' }] }, plan.blocks[0], block, plan, list).some((error) => error.includes('规划以外的资产')));
});

test('同段转场按确认顺序进行，不能跳过场景或倒退', () => {
  const plan = makePlan(); plan.scenes.push({ ...plan.scenes[0], id: 'scene_2' });
  const facts = { ...plan.blocks[0], sceneIds: ['scene_1', 'scene_2'] };
  const a = makeDraft().shots[0], b = { ...a, sceneId: 'scene_2' };
  assert.deepEqual(validatePlannedDraft({ shots: [a, b] }, facts, mapped.blocks[0], plan, assets), []);
  assert.ok(validatePlannedDraft({ shots: [a] }, facts, mapped.blocks[0], plan, assets).length);
  assert.ok(validatePlannedDraft({ shots: [b, a] }, facts, mapped.blocks[0], plan, assets).some(e => e.includes('转场顺序')));
});

test('剧本稿逐字、来源类型与画幅一致才允许继续，原文不能直接参与', () => {
  const screenplay = '【场景1】教室 · 隔天 · 内\n陆景行：我来了。';
  const snapshot = { source: 'screenplay', sourceText: screenplay, aspect: '16:9' };
  const ep = { screenplay_text: screenplay, aspect_ratio: '16:9' };
  assertSplitSourceFresh(snapshot, ep);
  assert.throws(() => assertSplitSourceFresh({ source: 'novel', sourceText: source, aspect: '16:9' }, ep), /过期/);
  for (const patch of [{ screenplay_text: screenplay + '\n' }, { screenplay_text: '' }, { aspect_ratio: '9:16' }]) {
    assert.throws(() => assertSplitSourceFresh(snapshot, { ...ep, ...patch }), /过期|剧本稿/);
  }
});
test('地点归一按去空白比较：内部空格不算称呼不同，也不误报无原文', () => {
  const plan = makePlan();
  plan.scenes[0].location = '教 室';
  const errors = validateFactPlan(plan, mapped.blocks, mapped.spans, assets);
  assert.ok(!errors.some(e => e.includes('称呼不同')), errors.join('；'));
  assert.ok(!errors.some(e => e.includes('没有对应原文')), errors.join('；'));
});
