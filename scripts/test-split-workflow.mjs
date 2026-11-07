// 真实主进程模块 + 隔离数据库 + 模拟模型；任何外部网络请求立即失败。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { seedDemo } from '../db/seed.mjs';
import { fitDurations } from '../src/shared/split.mjs';
import { hashText, hashFields } from '../db/lib/hash.mjs';

const root = process.cwd();
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'split-test-'));
process.env.STARMIX_DB = path.join(scratch, 'test.db');
process.env.STARMIX_CONFIG_DIR = path.join(scratch, 'config');
process.env.STARMIX_MEDIA_DIR = path.join(scratch, 'media');
const fakeKey = 'test-key-not-a-real-secret';
let api;
let checks = 0;
const ok = (name, fn) => { fn(); checks++; console.log('  ok   ' + name); };
const calls = [];
let analysisOverride = null;
let failShot = false;
let reviewMode = 'passed';
let beforeReviewResponse = null;
const isReview = body => body.messages[0].content.includes('独立剧情审阅员');
const reviewItems = drafts => drafts.map(draft => ({ ...draft, reviewId: draft.review?.id ?? null }));
let beforeShotResponse = null;
let holdRequest = false;
let requestStarted;
const response = value => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'http://127.0.0.1:19999/v1/chat/completions', '测试禁止外部网络');
  const body = JSON.parse(opts.body); calls.push(body);
  if (holdRequest) {
    requestStarted?.();
    return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }));
  }
  if (body.messages[0].content.includes('剧本事实规划员')) {
    const input = JSON.parse(body.messages[1].content);
    assert.equal(input.blocks, undefined, '新规划不能收到已按字数切好的交付段落');
    if (analysisOverride) return response(analysisOverride(input));
    const ids = input.source.filter(s => s.kind === 'body').map(s => s.id);
    return response({
      scenes: [{ id: 'classroom', location: '教室', time: '隔天', sourceSpanIds: ids, status: 'source' }],
      entities: [{ id: 'hero', name: '陆景行', aliases: [], type: 'character', sourceSpanIds: ids }],
      beats: input.source.filter(s => s.kind === 'body').map((span, index) => ({ id: 'beat_' + index, sceneId: 'classroom', kind: 'action', sourceSpanIds: [span.id], entityIds: ['hero'], event: '陆景行进入教室，坐下看书。', openingState: '隔天，陆景行来到教室。', closingState: '陆景行在教室里看书。' })),
    });
  }
  if (isReview(body)) {
    if (reviewMode === 'outage') throw new Error('模拟审阅服务不可用');
    const input = JSON.parse(body.messages[1].content);
    assert.ok(input.source.length && input.confirmedPlan && input.candidate);
    const checks = ['location', 'character', 'event', 'dialogue', 'continuity', 'narrative'].map(category => ({ category, result: 'pass', detail: '已与原文核对' }));
    const findings = [];
    if (reviewMode === 'priorConflict') {
      checks[0].result = 'fail';
      findings.push({ category: 'location', severity: 'block', kind: 'conflict', shotSeq: 1, field: 'action', actual: 'village road', expected: '延续前集已核验教室', message: '承接地点与提供的前集原文冲突', suggestion: '恢复已核验地点', sourceSpanIds: [input.priorContext.facts.find(fact => fact.kind === 'location').spans[0].id] });
    } else if (reviewMode === 'blocked') {
      checks[0].result = 'fail';
      findings.push({ category: 'location', severity: 'block', kind: 'conflict', shotSeq: 1, field: 'action', actual: 'village road', expected: '教室门口', message: '英文画面错误地回到村路', suggestion: '按教室重写', sourceSpanIds: [input.source[0].id] });
    } else if (reviewMode === 'uncertain') {
      checks[5].result = 'uncertain';
      findings.push({ category: 'narrative', severity: 'uncertain', kind: 'omission', shotSeq: null, field: null, actual: null, expected: '核对内心反应的表达', message: '此处内心活动的表现需核对', suggestion: '对照原文确认', sourceSpanIds: [input.source[0].id] });
    }
    if (beforeReviewResponse) { const effect = beforeReviewResponse; beforeReviewResponse = null; effect(); }
    return response({ summary: '独立剧情审阅完成', checks, findings });
  }
  if (failShot) throw new Error('模拟单段连接失败');
  const context = JSON.parse(body.messages[1].content.split('\n')[1]);
  const target = Number(body.messages[1].content.match(/段长：(\d+) 秒/)?.[1] ?? 15);
  const shotCount = target === 15 ? 5 : target === 20 ? 7 : 10;
  const durations = fitDurations(Array(shotCount).fill(3000), target);
  const payload = { title: '教室读书', carryIn: '模型错误的上塘村承接', carryOut: '模型擅自添加的结尾', soundscape: '教室翻书声', music: 'N/A', shots: Array.from({ length: shotCount }, (_, i) => ({
    seq: i + 1, durationMs: durations[i], shotSize: '中景', camera: 'Push In',
    action: '陆景行站在教室门口，迈步进入室内，随后在座位坐下，翻开面前的书本。' + 'The student enters the classroom, sits down and opens the book. Soft daylight falls across the desk while his hands turn the pages. He keeps his attention on the book, without any change of location.',
    dialogue: null, sfx: '翻书声', sceneId: context.scenes[0].id,
    beatIds: context.beats?.map(beat => beat.id), entityIds: context.entities.map(e => e.id), sourceSpanIds: context.source.map(s => s.id),
    cast: [], // 故意漏填，验证主进程按实际资产绑定统一审阅与落库内容。
  })) };
  if (beforeShotResponse) { const effect = beforeShotResponse; beforeShotResponse = null; effect(); }
  return response(payload);
};

try {
  const bundle = await rolldown({ input: '\0split-test-entry', platform: 'node',
    external: id => id !== 'electron' && !id.startsWith('.') && !id.startsWith('\0') && !path.isAbsolute(id),
    plugins: [{ name: 'test-runtime',
      resolveId(id) { if (id === 'electron') return '\0fake-electron'; if (id === '\0split-test-entry') return id; },
      load(id) {
        if (id === '\0fake-electron') return `export const app={isPackaged:false,getAppPath:()=>${JSON.stringify(root)},getPath:()=>${JSON.stringify(scratch)}};export const dialog={};export class BrowserWindow {}`;
        if (id === '\0split-test-entry') return ['db', 'config', 'skills', 'splitplan', 'split-snapshots', 'splitjob', 'split-review', 'shots', 'videogen', 'queries', 'episodes', 'split-context'].map(name => 'export * from ' + JSON.stringify(path.join(root, 'src/main', name + '.ts')) + ';').join('\n');
      },
    }], logLevel: 'silent',
  });
  await bundle.write({ file: path.join(scratch, 'backend.mjs'), format: 'esm' });
  await bundle.close();
  api = await import(pathToFileURL(path.join(scratch, 'backend.mjs')));
  const { db, migrated } = api.openDatabase(); seedDemo(db);
  const epId = 'ep_demo_01';
  const original = '第8章 引气修炼\n隔天，陆景行来到教室。\n陆景行进入教室，坐下看书。\n陆景行放下书，望向教室门口。';
  const setSource = text => db.prepare('UPDATE episodes SET script_text = ?, script_hash = ?, screenplay_text = ?, screenplay_hash = NULL WHERE id = ?').run(text, hashText(text), '', epId);
  setSource(original);
  db.prepare("UPDATE assets SET name = '陆景行' WHERE id = 'ast_lin_shen'").run();
  db.prepare("UPDATE assets SET name = '上塘村' WHERE id = 'ast_warehouse'").run();
  const config = api.saveProvider({ name: '模拟规划服务', kind: 'llm', baseUrl: 'http://127.0.0.1:19999/v1', model: 'frozen-model', apiKey: fakeKey });
  const providerId = config.providers.find(p => p.name === '模拟规划服务').id;
  api.setBinding({ task: 'shot-split', providerId, model: 'frozen-model', temperature: 0.2 });
  api.activateSkill('shot-split', 'shot-split-h3');
  const input = { episodeId: epId, durationTarget: 15, count: 2, performanceMode: 'normal', dialogueMode: 'locked', combat: false, extraPrompt: null };
  const prepare = async () => api.prepareSplitSnapshot({ ...input, requestId: crypto.randomUUID() });
  const waitJob = async id => {
    for (let tries = 0; tries < 100; tries++) {
      const job = api.getSplitJob(id);
      if (!['running', 'queued'].includes(job.status)) return job;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('模拟任务未完成');
  };
  const snap = await prepare();
  ok('独立数据库完成全部迁移，规划不会收到旧资产库', () => {
    assert.ok(migrated.some(m => m.startsWith('0012')));
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].messages[1].content.includes('上塘村'));
    assert.equal(snap.facts.scenes[0].location, '教室');
    assert.equal(snap.facts.entities.find(e => e.name === '教室').assetId, null);
    assert.equal(snap.facts.entities.find(e => e.name === '陆景行').assetId, 'ast_lin_shen');
    assert.ok(snap.warnings.some(w => w.includes('教室')));
    assert.ok(!JSON.stringify(db.prepare('SELECT snapshot_json FROM split_snapshots').all()).includes(fakeKey));
  });
  ok('确认参数不一致会原子回滚，不消耗规划', () => {
    assert.throws(() => api.startSplitJob({ ...input, combat: true, snapshotId: snap.id, facts: snap.facts }), /参数/);
    assert.equal(db.prepare('SELECT sealed FROM split_snapshots WHERE id = ?').get(snap.id).sealed, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'shot_split'").get().n, 0);
  });
  api.setBinding({ task: 'shot-split', providerId, model: 'new-live-model', temperature: 1 });
  api.activateSkill('shot-split', 'shot-split');
  const { jobId } = api.startSplitJob({ ...input, snapshotId: snap.id, facts: snap.facts });
  ok('同档运行中不允许重复起任务', () => assert.throws(() => api.startSplitJob({ ...input, snapshotId: snap.id, facts: snap.facts }), /后台/));
  const job = await waitJob(jobId);
  ok('生成使用冻结的模型与技能，承接来自确认规划而非上一段输出', () => {
    assert.equal(job.status, 'succeeded'); assert.equal(job.errors.length, 0); assert.equal(job.drafts.length, snap.blocks.length);
    for (const draft of job.drafts) {
      assert.equal(draft.problem, null, JSON.stringify(draft.issues));
      assert.ok(draft.promptVersion.startsWith('shot-split-h3@'));
      assert.equal(draft.carryIn, '隔天，陆景行来到教室。');
      assert.ok(draft.missing.includes('教室'));
    }
    for (const call of calls.slice(1)) { assert.equal(call.model, 'frozen-model'); assert.equal(call.temperature, isReview(call) ? 0 : 0.2); assert.ok(!call.messages[1].content.includes('上塘村')); }
    assert.throws(() => db.prepare('UPDATE split_snapshots SET source_hash = ? WHERE id = ?').run('tamper', snap.id), /不可修改/);
  });
  ok('剧情先识别完整事件再组段，已确认段数与事件边界一起冻结', () => {
    assert.equal(snap.grouping.version, 'scene-beats-v1'); assert.equal(snap.grouping.requestedCount, 2); assert.equal(snap.blocks.length, 2);
    assert.deepEqual(snap.blocks.flatMap(block => block.beatIds), snap.facts.beats.map(beat => beat.id));
    assert.deepEqual(snap.blocks.map(block => block.text).join(''), original);
    assert.ok(api.loadSplitSnapshot(snap.id,true).facts.blocks.every(block=>!block.userEdited), '未编辑的规划不能成为人工删改事件的凭证');
    assert.ok(job.drafts.every(draft => draft.shots.every(shot => shot.beatIds?.length)));
    const changed = structuredClone(snap.facts); changed.beats[0].sourceSpanIds = ['forged'];
    const legacy = { ...job.drafts[0], reviewId: job.drafts[0].review.id, shots: job.drafts[0].shots.map(shot => ({...shot, beatIds:[]})) };
    assert.throws(() => api.assertCandidateReviewed(api.loadSplitSnapshot(snap.id, true), legacy, legacy.reviewId), /版本不同/);
  });
  const appliedInput = { episodeId: epId, durationTarget: 15, mode: 'new', snapshotId: snap.id, items: reviewItems(job.drafts) };
  const countSets = () => db.prepare('SELECT COUNT(*) AS n FROM segment_sets').get().n;
  const originalSets = countSets();
  ok('缺段、错误镜头身份和错误承接在任何删除/写入之前拒绝', () => {
    assert.throws(() => api.applySplit({ ...appliedInput, items: job.drafts.slice(1) }), /覆盖/);
    const invalid = structuredClone(job.drafts); invalid[0].shots[0].sceneId = 'village';
    assert.throws(() => api.applySplit({ ...appliedInput, items: invalid }), /场景/);
    invalid[0] = structuredClone(job.drafts[0]); invalid[0].carryIn = '上塘村的土路上';
    assert.throws(() => api.applySplit({ ...appliedInput, items: invalid }), /承接/);
    assert.equal(countSets(), originalSets);
  });
  const result = api.applySplit(appliedInput);
  const rows = db.prepare('SELECT id, split_snapshot_id, source_index, review_hash FROM segments WHERE set_id = ? ORDER BY seq').all(result.setId);
  ok('来源、人物资产版本和复核指纹均真实落库，旧套保留', () => {
    assert.equal(countSets(), originalSets + 1); assert.equal(rows.length, snap.blocks.length);
    for (const [i, row] of rows.entries()) { assert.equal(row.split_snapshot_id, snap.id); assert.equal(row.source_index, i + 1); assert.ok(row.review_hash); }
    const detail = api.getSegmentDetail(rows[0].id); assert.equal(detail.provenance.modified, false); assert.ok(detail.provenance.sourceText.includes('陆景行'));
    const bindings = db.prepare('SELECT DISTINCT av.asset_id FROM shot_assets sa JOIN asset_versions av ON av.id=sa.asset_version_id JOIN shots sh ON sh.id=sa.shot_id WHERE sh.segment_id = ?').all(rows[0].id);
    assert.deepEqual(bindings.map(b => b.asset_id), ['ast_lin_shen']);
    assert.ok(db.prepare('SELECT source_json FROM shots WHERE segment_id=?').all(rows[0].id).every(r => JSON.parse(r.source_json).sourceSpanIds.length && JSON.parse(r.source_json).beatIds.length));
  });
  const frozen = api.loadSplitSnapshot(snap.id, true);
  const first = job.drafts[0];
  ok('独立审阅记录不可改写，初次保存的文字与资产指纹完全匹配', () => {
    assert.equal(first.review.status, 'passed');
    assert.equal(api.getSegmentDetail(rows[0].id).provenance.reviewStale, false);
    api.assertSegmentReviewed(rows[0].id);
    assert.throws(() => db.prepare("UPDATE split_semantic_reviews SET result='accepted' WHERE id=?").run(first.review.id), /不可修改/);
  });
  ok('伪造通过结论、复用其他记录或改过文字均不能绕过保存检查', () => {
    const invalid = reviewItems(job.drafts); invalid[0].reviewId = 'fake'; invalid[0].review = { status: 'passed' };
    assert.throws(() => api.applySplit({ ...appliedInput, items: invalid }), /不存在/);
    invalid[0] = { ...first, reviewId: first.review.id, title: first.title + '改动' };
    assert.throws(() => api.applySplit({ ...appliedInput, items: invalid }), /版本不同/);
    assert.equal(countSets(), originalSets + 1);
  });
  const wrong = structuredClone(first); wrong.shots[0].action += ' He returns to the village road.';
  reviewMode = 'blocked';
  const blocked = await api.reviewSplitCandidate(frozen, wrong);
  ok('合法来源编号配村路英文仍由语义报告阻止保存，明确冲突不能人工跳过', () => {
    assert.equal(blocked.status, 'blocked');
    assert.throws(() => api.assertCandidateReviewed(frozen, wrong, blocked.id), /事实冲突/);
    assert.throws(() => api.acceptSemanticReview(frozen, wrong, blocked.id, '试图跳过冲突'), /只有待核对/);
  });
  reviewMode = 'outage';
  const generatedCalls = () => calls.filter(call => !isReview(call) && !call.messages[0].content.includes('剧本事实规划员')).length;
  const before = generatedCalls();
  let auditJob = await api.retrySplitReview(jobId, 1);
  ok('审阅失败保留全部镜头，并且只重审不重复生成', () => { assert.equal(auditJob.drafts.length, job.drafts.length); assert.deepEqual(auditJob.drafts[0].shots, first.shots); assert.equal(auditJob.drafts[0].review.status, 'error'); assert.equal(generatedCalls(), before); });
  holdRequest = true;
  let reviewReady;
  const reviewStarted = new Promise(resolve => reviewReady = resolve); requestStarted = reviewReady;
  const cancellingReview = api.retrySplitReview(jobId, 1); await reviewStarted; api.cancelSplitJob(jobId); auditJob = await cancellingReview; holdRequest = false;
  ok('取消独立审阅后草稿仍可恢复，不能沿用上次通过', () => { assert.equal(auditJob.status, 'cancelled'); assert.equal(auditJob.drafts[0].review.status, 'error'); assert.deepEqual(auditJob.drafts[0].shots, first.shots); });
  reviewMode = 'uncertain'; auditJob = await api.retrySplitReview(jobId, 1);
  const uncertainId = auditJob.drafts[0].review.id;
  ok('待定项需要有效说明，旧ID不能代替当前审阅', () => {
    assert.throws(() => api.acceptSplitReview(jobId, 1, first.review.id, '已经核对过原文'), /已改变/);
    assert.throws(() => api.acceptSplitReview(jobId, 1, uncertainId, '好'), /5–1000/);
  });
  auditJob = api.acceptSplitReview(jobId, 1, uncertainId, '对照原文，此处通过自然反应表达内心活动。');
  ok('人工确认追加记录并保留原始待定报告、关联与说明', () => {
    assert.equal(api.loadSemanticReview(uncertainId).status, 'uncertain');
    assert.equal(auditJob.drafts[0].review.status, 'accepted');
    assert.equal(auditJob.drafts[0].review.parentReviewId, uncertainId);
    api.assertCandidateReviewed(frozen, auditJob.drafts[0], auditJob.drafts[0].review.id);
  });
  const current = api.getSegmentDetail(rows[0].id);
  api.saveSegment(current.id, { ...current, carryOut: '陆景行在教室座位翻书。' });
  ok('真实编辑保存后审阅失效，视频入口禁止继续使用旧结论', () => { assert.equal(api.getSegmentDetail(current.id).provenance.reviewStale, true); assert.throws(() => api.assertSegmentReviewed(current.id), /已修改/); assert.throws(() => api.previewSegmentPrompt(current.id), /修改|核对/); });
  await api.reviewSavedSegment(current.id);
  const savedUncertain = api.getSegmentDetail(current.id).provenance.review;
  assert.equal(savedUncertain.status, 'uncertain');
  api.acceptSavedSegmentReview(current.id, savedUncertain.id, '已核对原文，画面反应符合内心活动。');
  ok('保存后也可审阅及人工核对，恢复当前版本的可用状态', () => { api.assertSegmentReviewed(current.id); assert.equal(api.getSegmentDetail(current.id).provenance.reviewStale, false); });
  reviewMode = 'passed';
  beforeReviewResponse = () => api.saveSegment(current.id, { ...api.getSegmentDetail(current.id), title: '审阅期间修改标题' });
  await assert.rejects(api.reviewSavedSegment(current.id), /期间分镜内容已改变/);
  ok('审阅期间编辑不接受迟到通过，仍需重审', () => assert.equal(api.getSegmentDetail(current.id).provenance.reviewStale, true));
  await api.reviewSavedSegment(current.id); api.assertSegmentReviewed(current.id);
  const originalShot = api.getSegmentDetail(current.id).shots[0];
  const wrongVersion = db.prepare("SELECT av.id FROM asset_versions av JOIN assets a ON a.id=av.asset_id WHERE a.asset_type='scene' LIMIT 1").get().id;
  // 故意把另一类型资产改为同名，证明不能只依赖名字核验绑定。
  db.prepare("UPDATE assets SET name='陆景行' WHERE id=(SELECT asset_id FROM asset_versions WHERE id=?)").run(wrongVersion);
  api.setShotAssets(originalShot.id, [{ versionId: wrongVersion, role: 'scene' }]);
  const callsBeforeBinding = calls.length;
  await assert.rejects(api.reviewSavedSegment(current.id), /资产身份、版本或用途/);
  ok('同名异类资产不能借语义重审获得认可，付费请求前即拒绝', () => { assert.equal(calls.length, callsBeforeBinding); assert.equal(api.getSegmentDetail(current.id).provenance.reviewStale, true); assert.throws(() => api.assertSegmentReviewed(current.id), /资产身份/); });
  api.setShotAssets(originalShot.id, originalShot.assets.map(asset => ({versionId:asset.versionId,role:asset.role})));
  db.prepare("UPDATE assets SET name='上塘村' WHERE id=(SELECT asset_id FROM asset_versions WHERE id=?)").run(wrongVersion);
  api.assertSegmentReviewed(current.id);
  failShot = true;
  let retried = await api.retrySplitJob(jobId, 1);
  ok('失败重试在主进程持久化并保留其他段，不能跳过失败段写入', () => {
    assert.equal(retried.drafts.length, snap.blocks.length - 1); assert.equal(retried.errors[0].seq, 1);
    assert.equal(api.getSplitJob(jobId).errors[0].seq, 1);
    assert.throws(() => api.applySplit({ ...appliedInput, items: retried.drafts }), /覆盖/);
  });
  failShot = false; retried = await api.retrySplitJob(jobId, 1);
  ok('重试恢复完整结果并沿用同一模型和快照', () => {
    assert.equal(retried.drafts.length, snap.blocks.length); assert.equal(retried.errors.length, 0);
    assert.equal(calls.at(-1).model, 'frozen-model');
    assert.equal(api.getSplitJob(jobId).drafts[0].snapshotId, snap.id);
  });
  db.prepare("UPDATE segments SET carry_out = '人工修改' WHERE id = ?").run(rows[0].id);
  ok('人工修改承接后标记待复核', () => assert.equal(api.getSegmentDetail(rows[0].id).provenance.modified, true));
  setSource(original + '\n新的一句。');
  const requestsBeforeStale = calls.length;
  ok('原文改变后保存和视频预览拒绝旧快照', () => {
    assert.ok(api.getSplitJob(jobId).sourceIssue.includes('过期'));
    assert.throws(() => api.applySplit(appliedInput), /过期/);
    assert.throws(() => api.previewSegmentPrompt(rows[0].id), /过期/);
  });
  await assert.rejects(api.retrySplitJob(jobId, 1), /过期/);
  ok('失效重试在付费请求之前拒绝', () => assert.equal(calls.length, requestsBeforeStale));
  setSource(original);
  db.prepare("UPDATE assets SET active_version_id = 'av_lin_shen_02' WHERE id = 'ast_lin_shen'").run();
  ok('变更已预览造型会阻止静默换图', () => { assert.throws(() => api.applySplit(appliedInput), /造型/); assert.throws(() => api.previewSegmentPrompt(rows[0].id), /造型/); });
  db.prepare("UPDATE assets SET active_version_id = 'av_lin_shen_01' WHERE id = 'ast_lin_shen'").run();
  const midSnap = await prepare();
  beforeShotResponse = () => setSource(original + '\n生成中修改。');
  const midJob = await waitJob(api.startSplitJob({ ...input, snapshotId: midSnap.id, facts: midSnap.facts }).jobId);
  ok('生成途中改原文，迟到响应不进入可写入草稿', () => { assert.equal(midJob.drafts.length, 0); assert.ok(midJob.errors.every(e => e.message.includes('过期'))); });
  setSource(original);
  for (const skill of ['shot-split', 'shot-split-doc', 'shot-split-wuxi', 'shot-split-h3']) {
    api.activateSkill('shot-split', skill);
    for (const target of [15, 20, 30]) {
      const modeInput = { ...input, durationTarget: target, count: 1, performanceMode: 'chibi', dialogueMode: 'adapt', combat: true };
      const preview = await api.prepareSplitSnapshot({ ...modeInput, requestId: crypto.randomUUID() });
      const generated = await waitJob(api.startSplitJob({ ...modeInput, snapshotId: preview.id, facts: preview.facts }).jobId);
      assert.equal(generated.drafts.length, 1, JSON.stringify(generated.errors));
      assert.equal(generated.drafts[0].problem, null, JSON.stringify(generated.drafts[0].issues));
      const saved = api.applySplit({ episodeId: epId, durationTarget: target, mode: 'new', snapshotId: preview.id, items: reviewItems(generated.drafts) });
      assert.equal(saved.created, 1);
    }
  }
  ok('四套技能均通过 15/20/30 秒完整分析、生成及保存，多模式保持一致', () => assert.equal(db.prepare('SELECT COUNT(*) AS n FROM segments WHERE split_snapshot_id IS NOT NULL').get().n, rows.length + 12));
  // 已存在的schema 2审阅记录不含beatIds，新规范化逻辑须保留其可用性。
  const legacySnapshot = structuredClone(frozen); legacySnapshot.id='legacy_schema_2'; legacySnapshot.schemaVersion=2; delete legacySnapshot.grouping; delete legacySnapshot.facts.beats;
  legacySnapshot.reviewPolicy.version='story-review-v1';
  for(const block of [...legacySnapshot.blocks,...legacySnapshot.facts.blocks]) delete block.beatIds;
  const {planHash: ignoredHash,...legacyFields}=legacySnapshot; legacySnapshot.planHash=hashFields(legacyFields);
  db.prepare('INSERT INTO split_snapshots(id,episode_id,source_hash,snapshot_json,sealed,created_at) VALUES(?,?,?,?,1,?)').run(legacySnapshot.id,epId,legacySnapshot.sourceHash,JSON.stringify(legacySnapshot),Date.now());
  const legacyItems=[];
  for(const draft of job.drafts){const item=structuredClone(draft);item.snapshotId=legacySnapshot.id;for(const shot of item.shots)delete shot.beatIds;item.review=await api.reviewSplitCandidate(legacySnapshot,item);legacyItems.push({...item,reviewId:item.review.id});}
  const legacySaved=api.applySplit({...appliedInput,snapshotId:legacySnapshot.id,items:legacyItems});
  ok('schema 2旧分镜无事件字段时，审阅指纹和保存/视频门槛仍兼容',()=>{for(const row of db.prepare('SELECT id FROM segments WHERE set_id=?').all(legacySaved.setId))api.assertSegmentReviewed(row.id)});
  analysisOverride = input => {
    const body=input.source.filter(span=>span.kind==='body');let scene='classroom';
    const beats=body.map((span,index)=>{if(span.text.includes('走廊'))scene='hallway';return{id:'event_'+index,sceneId:scene,kind:'action',sourceSpanIds:[span.id],entityIds:['hero'],event:span.text,openingState:span.text,closingState:span.text}});
    return {scenes:['classroom','hallway'].map((id,index)=>({id,location:index?'走廊':'教室',time:null,status:'source',sourceSpanIds:body.filter(span=>span.text.includes(index?'走廊':'教室')).map(span=>span.id)})),entities:[{id:'hero',name:'陆景行',aliases:[],type:'character',sourceSpanIds:body.filter(span=>span.text.includes('陆景行')).map(span=>span.id)}],beats};
  };
  setSource('陆景行走进教室。陆景行坐下看书。随后陆景行来到走廊。陆景行推开窗户。');
  const sceneInput={...input,count:1};
  const scenePreview=await api.prepareSplitSnapshot({...sceneInput,requestId:crypto.randomUUID()});
  ok('期望1段而原文有2个连续场景时，预览明确建议2段，不消费镜头生成',()=>{assert.equal(scenePreview.grouping.requestedCount,1);assert.equal(scenePreview.blocks.length,2);assert.ok(scenePreview.grouping.warnings.some(w=>w.includes('期望1段')));assert.ok(scenePreview.facts.blocks.every(block=>block.sceneIds.length===1));});
  const changedPlan=structuredClone(scenePreview.facts);changedPlan.beats[0].event='擅自篡改事件';
  assert.throws(()=>api.startSplitJob({...sceneInput,snapshotId:scenePreview.id,facts:changedPlan}),/事件身份/);
  assert.throws(()=>api.startSplitJob({...sceneInput,count:2,snapshotId:scenePreview.id,facts:scenePreview.facts}),/期望段数/);
  const groupedJob=await waitJob(api.startSplitJob({...sceneInput,snapshotId:scenePreview.id,facts:scenePreview.facts}).jobId);
  ok('用户确认最终分段后，后台按冻结的2段执行，原期望值不会重新切段',()=>{assert.equal(groupedJob.drafts.length,2);assert.equal(groupedJob.errors.length,0);assert.ok(groupedJob.drafts.every(draft=>draft.shots.every(shot=>shot.beatIds?.length)))});
  const callsBeforeInvalidCount=calls.length;
  await assert.rejects(api.prepareSplitSnapshot({...sceneInput,count:1.5,requestId:crypto.randomUUID()}),/期望段数/);
  ok('非法期望段数在模型请求前拒绝',()=>assert.equal(calls.length,callsBeforeInvalidCount));
  analysisOverride=null;setSource(original);
  holdRequest = true;
  const ready = new Promise(resolve => requestStarted = resolve);
  const cancelId = crypto.randomUUID();
  const pending = api.prepareSplitSnapshot({ ...input, requestId: cancelId });
  await ready; api.cancelSplitSnapshot(cancelId); await assert.rejects(pending, /取消/);
  holdRequest = false;
  ok('剧情分析可取消且不会创建生成任务', () => assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='running'").get().n, 0));
  // 相邻三集链路：引用的是原文事实，绝不读取旧分镜的 carryOut 当故事来源。
  const createEpisode = (id, seq, text) => db.prepare(`INSERT INTO episodes(id,project_id,seq,title,chapter_from,chapter_to,script_text,script_hash,created_at,updated_at)
    VALUES(?,'prj_demo',?,?,1,1,?,?,?,?)`).run(id,seq,'承接测试'+seq,text,hashText(text),Date.now(),Date.now());
  const previousText='夜晚，陆景行在教室坐下。陆景行翻开书。';
  createEpisode('context_100',100,previousText);
  createEpisode('context_101',101,'陆景行继续翻书。陆景行轻轻点头。');
  createEpisode('context_102',102,'陆景行继续阅读。陆景行合上书。');
  let wantInheritance=true;
  analysisOverride=analysis=>{
    const body=analysis.source.filter(span=>span.kind==='body'),ids=body.map(span=>span.id),text=body.map(span=>span.text).join('');
    let location=text.includes('图书馆')?'图书馆':text.includes('教室')?'教室':null,time=text.includes('夜晚')?'夜晚':text.includes('隔天')?'隔天':null;
    const inheritedFrom={};
    if(wantInheritance&&!text.includes('隔天'))for(const fact of analysis.previousContext?.facts??[]){if(fact.kind==='location'&&!location){location=fact.value;inheritedFrom.location=fact.id;}if(fact.kind==='time'&&!time){time=fact.value;inheritedFrom.time=fact.id;}}
    return {scenes:[{id:'room',location,time,sourceSpanIds:ids,status:Object.keys(inheritedFrom).length?'inherited':location?'source':'unknown',...(Object.keys(inheritedFrom).length?{inheritedFrom}:{})}],
      entities:[{id:'hero',name:'陆景行',aliases:[],type:'character',sourceSpanIds:ids}],
      beats:body.map((span,index)=>({id:'context_beat_'+index,sceneId:'room',kind:span.text.includes('回忆')?'memory':'action',sourceSpanIds:[span.id],entityIds:['hero'],event:span.text,openingState:span.text,closingState:span.text}))};
  };
  const contextInput=(id,extra={})=>({...input,episodeId:id,count:1,...extra});
  const previewContext=(id,extra={})=>api.prepareSplitSnapshot({...contextInput(id,extra),requestId:crypto.randomUUID()});
  const generateContext=async(id,preview,extra={})=>waitJob(api.startSplitJob({...contextInput(id,extra),snapshotId:preview.id,facts:preview.facts}).jobId);
  const saveContext=(id,preview,generated)=>{
    assert.equal(generated.errors.length,0,JSON.stringify(generated.errors));
    const result=api.applySplit({episodeId:id,durationTarget:15,mode:'new',snapshotId:preview.id,items:reviewItems(generated.drafts)});
    api.setActiveSegmentSet(result.setId);return result;
  };
  const priorPreview=await previewContext('context_100',{inheritPrevious:false});
  const priorGenerated=await generateContext('context_100',priorPreview,{inheritPrevious:false});
  const priorSaved=saveContext('context_100',priorPreview,priorGenerated);
  const nextPreview=await previewContext('context_101');
  ok('前集原文结尾事实经完整保存及独立审阅后才可作为本集候选',()=>{
    assert.equal(nextPreview.priorContext.dependency.episodeId,'context_100');assert.equal(nextPreview.priorContext.facts.length,2);
    assert.equal(nextPreview.facts.scenes[0].location,'教室');assert.equal(nextPreview.facts.scenes[0].time,'夜晚');
    assert.equal(nextPreview.facts.scenes[0].status,'inherited');assert.equal(nextPreview.schemaVersion,undefined);
    assert.ok(nextPreview.priorContext.facts.every(fact=>fact.spans.every(span=>span.id.startsWith('prior_'))));
    assert.ok(nextPreview.blocks.every(block=>block.sourceSpanIds.every(id=>!id.startsWith('prior_'))));
  });
  ok('改变前文选项会原子拒绝，未确认的规划仍可使用',()=>{
    assert.throws(()=>api.startSplitJob({...contextInput('context_101',{inheritPrevious:false}),snapshotId:nextPreview.id,facts:nextPreview.facts}),/前集承接选项/);
    assert.equal(db.prepare('SELECT sealed FROM split_snapshots WHERE id=?').get(nextPreview.id).sealed,0);
  });
  const nextGenerated=await generateContext('context_101',nextPreview),nextSaved=saveContext('context_101',nextPreview,nextGenerated);
  const nextRow=db.prepare('SELECT id FROM segments WHERE set_id=?').get(nextSaved.setId);
  const lastReviewCall=calls.filter(isReview).at(-1),reviewRequest=JSON.parse(lastReviewCall.messages[1].content);
  ok('生成/独立审核收到逐段使用的前集原文证据，保存后可预览出处',()=>{
    assert.equal(reviewRequest.priorContext.facts.length,2);assert.ok(reviewRequest.supportingSource.some(span=>span.id.startsWith('prior_')));
    const detail=api.getSegmentDetail(nextRow.id);assert.equal(detail.provenance.priorContext.dependency.episodeId,'context_100');assert.equal(detail.provenance.sourceIssue,null);api.assertSegmentReviewed(nextRow.id);
  });
  reviewMode='priorConflict';
  const conflictItem=structuredClone(nextGenerated.drafts[0]);conflictItem.shots[0].action='The hero returns to the village road.';
  const conflictReview=await api.reviewSplitCandidate(api.loadSplitSnapshot(nextPreview.id,true),conflictItem);
  reviewMode='passed';
  ok('独立审阅可用前集证据定位承接冲突，错误产物不能保存',()=>{
    assert.equal(conflictReview.status,'blocked');assert.ok(conflictReview.findings[0].sourceSpanIds[0].startsWith('prior_'));
    assert.throws(()=>api.applySplit({episodeId:'context_101',durationTarget:15,mode:'new',snapshotId:nextPreview.id,items:[{...conflictItem,reviewId:conflictReview.id}]}),/承接地点|剧情审阅|冲突/);
  });
  const thirdPreview=await previewContext('context_102'),thirdGenerated=await generateContext('context_102',thirdPreview),thirdSaved=saveContext('context_102',thirdPreview,thirdGenerated);
  const thirdRow=db.prepare('SELECT id,content_hash FROM segments WHERE set_id=?').get(thirdSaved.setId);
  db.prepare(`INSERT INTO outputs(id,job_id,episode_id,segment_id,kind,local_path,source_hash,created_at) VALUES('context_video',?,'context_102',?,'video','fixture-no-real-video.mp4',?,?)`).run(thirdGenerated.id,thirdRow.id,thirdRow.content_hash,Date.now());
  ok('连续继承保留最初原文出处，依赖链经中间集传递',()=>{
    assert.equal(thirdPreview.priorContext.dependency.episodeId,'context_101');assert.ok(thirdPreview.priorContext.facts.every(fact=>fact.episodeId==='context_100'));
    assert.equal(api.snapshotIssue(api.loadSplitSnapshot(thirdPreview.id,true)),null);
  });
  const optedOut=await previewContext('context_101',{inheritPrevious:false});
  wantInheritance=false;const unusedContext=await previewContext('context_101');wantInheritance=true;
  const updatePrior=text=>db.prepare('UPDATE episodes SET script_text=?,script_hash=? WHERE id=?').run(text,hashText(text),'context_100');
  setSource(original+'\n无关集发生变化。');
  ok('无关集变化不污染已引用的承接链',()=>assert.equal(api.snapshotIssue(api.loadSplitSnapshot(thirdPreview.id,true)),null));setSource(original);
  updatePrior(previousText+'\n原文变更。');
  ok('前集原文变化传播到后两集，保存、视频与任务入口均提示失效',()=>{
    const current=api.loadSplitSnapshot(nextPreview.id,true),third=api.loadSplitSnapshot(thirdPreview.id,true);
    assert.match(api.snapshotIssue(current),/前集承接依据已失效/);assert.match(api.snapshotIssue(third),/第100集/);
    assert.throws(()=>api.applySplit({episodeId:'context_101',durationTarget:15,mode:'new',snapshotId:nextPreview.id,items:reviewItems(nextGenerated.drafts)}),/前集承接依据已失效/);
    assert.throws(()=>api.previewSegmentPrompt(thirdRow.id),/前集承接依据已失效/);assert.throws(()=>api.assertSegmentReviewed(thirdRow.id),/前集承接依据已失效/);
    assert.match(api.getSplitJob(thirdGenerated.id).sourceIssue,/前集承接依据已失效/);
    assert.equal(api.getSegmentDetail(thirdRow.id).stale,true);assert.ok(api.getShotsBoard('context_102',15).segments.every(segment=>segment.stale));
    const canvas=api.getCanvasBoard('context_102',15);assert.equal(canvas.segments[0].stale,true);assert.equal(canvas.segments[0].outputs[0].stale,true);assert.match(canvas.segments[0].blocked,/前集承接依据已失效/);assert.equal(api.getEpisodeDetail('context_102').stale.outputs,1);
    assert.equal(api.getEpisodeDetail('context_102').stale.segments,1);assert.equal(api.listEpisodes('prj_demo').find(episode=>episode.id==='context_102').stale.segments,1);
  });
  ok('关闭继承或未引用候选时，前集变化不会无故阻塞规划',()=>{
    assert.equal(api.snapshotIssue(api.loadSplitSnapshot(optedOut.id)),null);assert.equal(api.snapshotIssue(api.loadSplitSnapshot(unusedContext.id)),null);
    assert.equal(optedOut.facts.scenes[0].location,null);assert.equal(unusedContext.facts.scenes[0].location,null);
  });
  updatePrior(previousText);
  const priorShot=db.prepare('SELECT sh.id,sh.action FROM shots sh JOIN segments s ON s.id=sh.segment_id WHERE s.set_id=? ORDER BY sh.seq LIMIT 1').get(priorSaved.setId);
  db.prepare('UPDATE shots SET action=? WHERE id=?').run('改过的旧镜头。',priorShot.id);
  ok('直接修改前集镜头的实际文字也会失效，不能仅靠旧内容指纹蒙混',()=>assert.match(api.snapshotIssue(api.loadSplitSnapshot(thirdPreview.id,true)),/前集承接依据已失效/));
  db.prepare('UPDATE shots SET action=? WHERE id=?').run(priorShot.action,priorShot.id);
  db.prepare('UPDATE segment_sets SET is_active=0 WHERE id=?').run(priorSaved.setId);
  ok('默认方案变化会使已引用的承接失效',()=>assert.match(api.snapshotIssue(api.loadSplitSnapshot(nextPreview.id,true)),/默认分镜方案/));
  db.prepare('UPDATE segment_sets SET is_active=1 WHERE id=?').run(priorSaved.setId);
  const previousReview=db.prepare('SELECT id,semantic_review_id FROM segments WHERE set_id=?').get(priorSaved.setId);
  db.prepare('UPDATE segments SET semantic_review_id=NULL WHERE id=?').run(previousReview.id);
  const unavailable=await previewContext('context_101');
  ok('前集尚未审阅的版本不提供候选，也不把旧地点强加给本集',()=>{assert.equal(unavailable.priorContext.facts.length,0);assert.equal(unavailable.facts.scenes[0].location,null);assert.match(unavailable.priorContext.note,/暂不可用/)});
  db.prepare('UPDATE segments SET semantic_review_id=? WHERE id=?').run(previousReview.semantic_review_id,previousReview.id);
  const originalNext=db.prepare('SELECT script_text FROM episodes WHERE id=?').get('context_101').script_text;
  db.prepare('UPDATE episodes SET script_text=?,script_hash=? WHERE id=?').run('隔天，陆景行走进图书馆。',hashText('隔天，陆景行走进图书馆。'),'context_101');
  const explicitPlace=await previewContext('context_101');
  ok('本集明确转场与时间优先，前集教室只作未引用候选',()=>{assert.equal(explicitPlace.facts.scenes[0].location,'图书馆');assert.equal(explicitPlace.facts.scenes[0].time,'隔天');assert.equal(explicitPlace.facts.scenes[0].inheritedFrom,undefined)});
  db.prepare('UPDATE episodes SET script_text=?,script_hash=? WHERE id=?').run(originalNext,hashText(originalNext),'context_101');
  const latePreview=await previewContext('context_101');
  beforeShotResponse=()=>updatePrior(previousText+'\n生成中前文变更。');
  const lateJob=await generateContext('context_101',latePreview);
  ok('生成中前集发生变化时，迟到镜头不能成为可保存草稿',()=>{assert.equal(lateJob.drafts.length,0);assert.ok(lateJob.errors.every(error=>error.message.includes('前集承接依据已失效')))});
  updatePrior(previousText);
  db.exec('SAVEPOINT incomplete_context');
  try {
    api.createSegment('context_100',15);
    const incomplete=api.collectPreviousContext('context_101',15,true);
    ok('前集方案被增删或未完整保存时，不回退到其他旧产物',()=>{assert.equal(incomplete.facts.length,0);assert.match(incomplete.note,/未完整保存/)});
  } finally { db.exec('ROLLBACK TO incomplete_context');db.exec('RELEASE incomplete_context'); }
  db.exec('SAVEPOINT ambiguous_context');
  try {
    api.createSegment('context_100',20);
    const ambiguous=api.collectPreviousContext('context_101',30,true),sameTarget=api.collectPreviousContext('context_101',15,true);
    ok('多档默认方案无同档匹配时不猜选，同档已审核方案仍可使用',()=>{assert.equal(ambiguous.facts.length,0);assert.match(ambiguous.note,/唯一/);assert.equal(sameTarget.facts.length,2)});
  } finally { db.exec('ROLLBACK TO ambiguous_context');db.exec('RELEASE ambiguous_context'); }
  db.prepare('UPDATE episodes SET seq=99 WHERE id=?').run('context_100');
  ok('分集顺序变化使已封存承接失效',()=>assert.match(api.snapshotIssue(api.loadSplitSnapshot(nextPreview.id,true)),/分集顺序/));
  db.prepare('UPDATE episodes SET seq=100 WHERE id=?').run('context_100');
  createEpisode('memory_200',200,'陆景行在教室看书。陆景行回忆上塘村。');
  createEpisode('memory_201',201,'陆景行继续阅读。');
  const memoryPreview=await previewContext('memory_200',{inheritPrevious:false}),memoryGenerated=await generateContext('memory_200',memoryPreview,{inheritPrevious:false});
  saveContext('memory_200',memoryPreview,memoryGenerated);
  const memoryContext=api.collectPreviousContext('memory_201',15,true);
  ok('前集以回忆结束时不把回忆地点当作下一集现实场景',()=>{assert.equal(memoryContext.facts.length,0);assert.match(memoryContext.note,/结尾为回忆/)});
  analysisOverride=null;
  ok('删除项目时新快照及分镜来源外键可正确级联', () => { db.prepare('DELETE FROM projects WHERE id = ?').run('prj_demo'); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots').get().n, 0); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_semantic_reviews').get().n, 0); assert.deepEqual(db.pragma('foreign_key_check'), []); });
  console.log(`拆镜机制集成验证：${checks} 项通过；未访问用户数据或真实模型。`);
} finally {
  api?.closeDatabase();
  // 只清理当前测试通过 mkdtemp 创建的、位于工作区 .tmp 内的目录。
  if (path.dirname(scratch) === tmpRoot && path.basename(scratch).startsWith('split-test-')) rmSync(scratch, { recursive: true, force: true });
}
