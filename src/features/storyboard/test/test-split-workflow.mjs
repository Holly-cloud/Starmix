// 真实主进程模块 + 隔离数据库 + 模拟模型；任何外部网络请求立即失败。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { seedDemo } from '../../../../db/seed.mjs';
import { expectedShots, fitDurations } from '../main/generate/split.mjs';
import { buildStorySources } from '../main/plan/story-grouping.mjs';
import { hashText, hashFields } from '../../../../db/lib/hash.mjs';

const root = process.cwd();
const SPLIT_LAYERS = {
  'split-source': 'source', 'novel-stats': 'source', 'prior-context': 'source', 'prior-context-read': 'source',
  engines: 'plan', 'engine-prompts': 'plan', modes: 'plan', 'story-grouping': 'plan', 'split-provenance': 'plan', 'split-plan': 'plan', preparation: 'plan',
  generate: 'generate', 'split-job': 'generate', 'split-grounding': 'generate', split: 'generate',
  validate: 'check', 'split-check': 'check',
  shots: 'store', apply: 'store', 'split-snapshots': 'store', 'shot-assets': 'store',
};
const modPath = (name) => {
  if (name === 'asset') return path.join(root, 'src/features/assets/index.ts');
  if (name.startsWith('split/')) {
    const file = name.slice(6);
    const layer = SPLIT_LAYERS[file];
    if (layer) return path.join(root, 'src/features/storyboard/main', layer, file + '.ts');
    return path.join(root, 'src/features/storyboard/main', file + '.ts');
  }
  if (name === 'render/video-gen') return path.join(root, 'src/features/film/main/generate/video.ts');
  if (name === 'film/board') return path.join(root, 'src/features/film/main/store/board.ts');
  if (name === 'project/screenplay') return path.join(root, 'src/features/writing/screenplay/main/screenplay.ts');
  const [head, ...rest] = name.split('/');
  const bases = { core: 'src/platform/core', config: 'src/platform/config', updater: 'src/platform/updater', backend: 'src/platform/comfy', qa: 'src/qa', render: 'src/platform/render', project: 'src/features/writing/project/main' };
  return path.join(root, bases[head], rest.join('/') + '.ts');
};
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'split-test-'));
process.env.STARMIX_DATA_DIR = scratch;
const fakeKey = 'test-key-not-a-real-secret';
let api;
let checks = 0;
const ok = (name, fn) => { fn(); checks++; console.log('  ok   ' + name); };
const calls = [];
const destinations = [];
let analysisOverride = null;
let checkMatches = null;
let failShot = false;
let shotProblemSeq = null;
let repairOnceSeq = null;
let stallShot = false;
let probeReply = 'pong';
let probeFinish = 'stop';
let beforeShotResponse = null;
let shotDelay = null;
let streamReasoning = false;
let inflight = 0;
let maxInflight = 0;
let holdRequest = false;
let requestStarted;
let videoPollMode = 'fail';
let videoPosts = 0;
let acceptedPersistedBeforePoll = false;
const response = value => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
// 思考模型的形状：先若干笔 reasoning_content，再若干笔 content
const sseResponse = (reasoning, content) => new Response(
  [...reasoning.map(piece => ({ delta: { reasoning_content: piece } })), ...content.map(piece => ({ delta: { content: piece } }))]
    .map(choice => `data: ${JSON.stringify({ choices: [choice] })}\n\n`).join('') + 'data: [DONE]\n\n',
  { status: 200, headers: { 'content-type': 'text/event-stream' } },
);
globalThis.fetch = async (url, opts) => {
  const href = String(url);
  if (href === 'http://127.0.0.1:19996/v1/api/generate') {
    videoPosts += 1;
    return new Response(JSON.stringify({ id: 'remote_video_task_1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (href.startsWith('http://127.0.0.1:19996/v1/api/result?')) {
    const row = api?.getDatabase().prepare("SELECT output_json FROM jobs WHERE kind='video_gen' ORDER BY created_at DESC LIMIT 1").get();
    acceptedPersistedBeforePoll = Boolean(row?.output_json && JSON.parse(row.output_json).providerTaskId === 'remote_video_task_1');
    if (videoPollMode === 'fail') throw new Error('模拟轮询网络中断');
    return new Response(JSON.stringify({ status: 'succeeded', results: [{ url: 'http://127.0.0.1:19996/video.mp4' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (href === 'http://127.0.0.1:19996/video.mp4') {
    return new Response(Buffer.from('fake-video-bytes'), { status: 200, headers: { 'content-type': 'video/mp4' } });
  }
  assert.ok(['http://127.0.0.1:19999/v1/chat/completions', 'http://127.0.0.1:19998/v1/chat/completions'].includes(url), '测试禁止外部网络');
  destinations.push({ url, authorization: opts.headers.authorization });
  const body = JSON.parse(opts.body); calls.push(body);
  if (body.messages.length === 1) return new Response(JSON.stringify({model:body.model,choices:[{message:{content:probeReply},finish_reason:probeFinish}]}));
  if (holdRequest) {
    requestStarted?.();
    return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true }));
  }
  if (body.messages[0].content.includes('剧本事实规划员') || body.messages[0].content.includes('小说事实规划员')) {
    const input = JSON.parse(body.messages[1].content);
    assert.equal(input.blocks, undefined, '新规划不能收到已按字数切好的交付段落');
    assert.ok(Array.isArray(input.source) && input.source.every(span => span.id && span.kind && typeof span.text === 'string'), '规划模型应收到整集原文坐标');
    assert.equal(input.spans, undefined, '原文坐标只通过 source 发送一次');
    if (analysisOverride) return response(analysisOverride(input));
    const bodySpans = input.source.filter(s => s.kind === 'body');
    const allIds = input.source.map(span => span.id);
    if (body.messages[0].content.includes('小说事实规划员')) {
      return response({
        scenes: [{ id: 'door', location: '门口', time: '雨夜', sourceSpanIds: allIds, status: 'source' }],
        entities: [{ id: 'hero', name: '林深', aliases: [], type: 'character', sourceSpanIds: bodySpans.map(span => span.id) }],
        beats: bodySpans.map((span, index) => ({ id: 'beat_' + index, sceneId: 'door', kind: 'action', sourceSpanIds: [span.id], entityIds: ['hero'], event: '林深站在门口，没有回答。', openingState: '雨夜，林深站在门口。', closingState: '林深沉默站着。' })),
      });
    }
    return response({
      scenes: [{ id: 'classroom', location: '教室', time: '隔天', sourceSpanIds: allIds, status: 'source' }],
      entities: [{ id: 'hero', name: '陆景行', aliases: [], type: 'character', sourceSpanIds: bodySpans.map(span => span.id) }],
      beats: bodySpans.map((span, index) => ({ id: 'beat_' + index, sceneId: 'classroom', kind: 'action', sourceSpanIds: [span.id], entityIds: ['hero'], event: '陆景行进入教室，坐下看书。', openingState: '隔天，陆景行来到教室。', closingState: '陆景行在教室里看书。' })),
    });
  }
  if (body.messages[0].content.includes('短剧资产名判定员')) {
    const input = JSON.parse(body.messages[1].content);
    const reply = checkMatches
      ? checkMatches(input)
      : { matches: (input.names ?? []).map((item) => ({ name: item.name, assetId: null })) };
    return response(reply);
  }
  if (failShot) throw new Error('模拟单段连接失败');
  if (stallShot) return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {once:true}));
  const context = JSON.parse(body.messages[1].content.split('\n')[1]);
  inflight += 1; maxInflight = Math.max(maxInflight, inflight);
  const target = Number(body.messages[1].content.match(/段长：(\d+) 秒/)?.[1] ?? 15);
  const seq = Number(body.messages[1].content.match(/段号：第 (\d+) 段/)?.[1] ?? 0);
  const shotCount = expectedShots(target);
  const durations = fitDurations(Array(shotCount).fill(3000), target);
  const payload = { title: '教室读书', carryIn: '模型错误的上塘村承接', carryOut: '模型擅自添加的结尾', soundscape: '教室翻书声', music: 'N/A', shots: Array.from({ length: shotCount }, (_, i) => ({
    seq: i + 1, durationMs: durations[i], shotSize: '中景', camera: 'Push In',
    lighting: 'Soft daylight falls from the classroom windows.', mood: 'Quiet and attentive.',
    action: `${context.entities?.[0]?.name ?? '角色'}站在门口，抬头看向雨幕。` + 'The figure stands at the door, looking into the rain. The camera holds on the still posture and the doorway while the rain falls beyond it.',
    dialogue: null, sfx: '翻书声', sceneId: context.scenes[0].id,
    beatIds: context.beats?.map(beat => beat.id), entityIds: context.entities.map(e => e.id), sourceSpanIds: context.source.map(s => s.id),
    cast: [], // 故意漏填，验证主进程按实际资产绑定统一落库内容。
  })) };
  if (beforeShotResponse) { const effect = beforeShotResponse; beforeShotResponse = null; effect(); }
  if (shotProblemSeq === seq) payload.shots = payload.shots.slice(0, -1);
  if (repairOnceSeq === seq) { payload.shots = payload.shots.slice(0, -1); repairOnceSeq = null; }
  if (shotDelay) await shotDelay(seq);
  inflight -= 1;
  if (streamReasoning) {
    const json = JSON.stringify(payload);
    const mid = Math.floor(json.length / 2);
    return sseResponse(['先想一下场景。', '再核对事件归属。'], [json.slice(0, mid), json.slice(mid)]);
  }
  return response(payload);
};

try {
  const bundle = await rolldown({ input: '\0split-test-entry', platform: 'node',
    external: id => id !== 'electron' && !id.startsWith('.') && !id.startsWith('\0') && !path.isAbsolute(id),
    plugins: [{ name: 'test-runtime',
      resolveId(id) { if (id === 'electron') return '\0fake-electron'; if (id === '\0split-test-entry') return id; },
      load(id) {
        if (id === '\0fake-electron') return `export const app={isPackaged:false,getAppPath:()=>${JSON.stringify(root)},getPath:()=>${JSON.stringify(scratch)}};export const dialog={};export const shell={};export const ipcMain={handle(){},on(){}};export const nativeImage={createFromBuffer:()=>({getSize:()=>({width:0,height:0})}),createFromDataURL:()=>({isEmpty:()=>false,getSize:()=>({width:1,height:1})})};export class BrowserWindow {}`;
        if (id === '\0split-test-entry') return ['core/db', 'config/config', 'render/skills', 'split/preparation', 'split/split-plan', 'split/split-snapshots', 'split/split-job', 'split/split-check', 'split/apply', 'split/shots', 'render/video-gen', 'film/board', 'project/queries', 'project/episodes', 'split/prior-context', 'render/providers', 'render/tasks', 'render/llm-streams', 'asset'].map(name => 'export * from ' + JSON.stringify(modPath(name)) + ';').join('\n');
      },
    }], logLevel: 'silent',
  });
  await bundle.write({ file: path.join(scratch, 'backend.mjs'), format: 'esm' });
  await bundle.close();
  api = await import(pathToFileURL(path.join(scratch, 'backend.mjs')));
  const { db, migrated } = api.openDatabase(); seedDemo(db);
  const epId = 'ep_demo_01';
  const original = '第8章 引气修炼\n隔天，陆景行来到教室。\n陆景行进入教室，坐下看书。\n陆景行放下书，望向教室门口。';
  const setSource = text => db.prepare('UPDATE episodes SET script_text = ?, script_hash = ?, screenplay_text = ?, screenplay_hash = ? WHERE id = ?').run(text, hashText(text), text, hashText(text), epId);
  setSource(original);
  db.prepare("UPDATE assets SET name = '陆景行' WHERE id = 'ast_lin_shen'").run();
  db.prepare("UPDATE assets SET name = '上塘村' WHERE id = 'ast_warehouse'").run();
  const config = api.saveProvider({ name: '模拟规划服务', kind: 'llm', baseUrl: 'http://127.0.0.1:19999/v1', model: 'frozen-model', apiKey: fakeKey });
  const providerId = config.providers.find(p => p.name === '模拟规划服务').id;
  api.setBinding({ task: 'shot-split', providerId, model: 'frozen-model', temperature: 0.2 });
  api.activateSkill('shot-split', 'shot-split-h3');
  const input = { episodeId: epId, durationTarget: 15, count: 2, performanceMode: 'normal', dialogueMode: 'locked', combat: false, extraPrompt: null };
  const beforeRead = calls.length;
  const preparation = api.getSplitPreparation(epId, 15);
  ok('准备查询只读剧本统计与保存目标，不产生切块或模型调用', () => {
    assert.equal(preparation.sourceStats.scenes, 1);
    assert.equal(preparation.episodeId, epId);
    for (const field of ['blocks', 'segmentCount', 'recommendedSegments', 'estimateMs']) assert.ok(!(field in preparation));
    assert.equal(calls.length, beforeRead);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots').get().n, 0);
    assert.equal(preparation.existingSets, api.segmentSetsOf(epId, 15).length);
    assert.equal(preparation.activeSetId, api.pickSet(null, api.segmentSetsOf(epId, 15))?.id ?? null);
  });
  const snapshotsBeforeInvalid = db.prepare('SELECT COUNT(*) AS n FROM split_snapshots').get().n;
  for (const text of ['【场景1】教室 · 日 · 内', '---\n。。。']) {
    setSource(text);
    assert.throws(() => api.getSplitPreparation(epId, 15), /场景正文/);
    await assert.rejects(api.prepareSplitSnapshot({ ...input, requestId: crypto.randomUUID() }), /场景正文/);
  }
  setSource(original);
  await assert.rejects(api.prepareSplitSnapshot({ ...input, durationTarget: 9, requestId: crypto.randomUUID() }), /段长/);
  await assert.rejects(api.prepareSplitSnapshot({ ...input, episodeId: 'missing-episode', requestId: crypto.randomUUID() }), /不存在/);
  ok('无效素材、段长及不存在的分集在付费请求与快照写入前拒绝', () => {
    assert.equal(calls.length, beforeRead);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots').get().n, snapshotsBeforeInvalid);
  });
  // 原文只是改编来源：没有剧本稿时必须在请求模型前拒绝拆镜
  db.prepare('UPDATE episodes SET screenplay_text = ? WHERE id = ?').run('', epId);
  await assert.rejects(api.prepareSplitSnapshot({ ...input, requestId: crypto.randomUUID() }), /剧本稿/);
  db.prepare('UPDATE episodes SET screenplay_text = ?, screenplay_hash = ? WHERE id = ?').run(original, hashText(original), epId);
  const prepare = async () => api.prepareSplitSnapshot({ ...input, requestId: crypto.randomUUID() });
  const waitJob = async id => {
    for (let tries = 0; tries < 100; tries++) {
      const job = api.getSplitJob(id);
      if (!['running', 'queued'].includes(job.status)) return job;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('模拟任务未完成');
  };
  const analysisProgress=[];
  const snap = await api.prepareSplitSnapshot({...input,requestId:crypto.randomUUID()},{onProgress:progress=>analysisProgress.push(progress)});
  ok('独立数据库完成全部迁移，规划不会收到旧资产库', () => {
    assert.ok(migrated.some(m => m.startsWith('0012')));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].stream,true);assert.equal(calls[0].max_tokens,204800);
    assert.equal(analysisProgress[0].stage,'requesting');assert.equal(analysisProgress.at(-1).stage,'checking');assert.ok(analysisProgress.at(-1).receivedChars>0);
    assert.equal(api.loadSplitSnapshot(snap.id).analysis.status,'completed');
    assert.deepEqual(JSON.parse(calls[0].messages[1].content).source, buildStorySources(original).map(({ id, kind, text }) => ({ id, kind, text })), '模型收到完整原文坐标，包含标题、段落和标点');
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
    // 资产名判定会合法地收到资产库描述；这里只校验分镜生成请求不带旧资产库
    const shotCalls = calls.slice(1).filter((call) => !call.messages[0].content.includes('短剧资产名判定员'));
    assert.ok(shotCalls.length >= job.drafts.length);
    for (const call of shotCalls) { assert.equal(call.model, 'frozen-model'); assert.equal(call.temperature, 0.2); assert.ok(!call.messages[1].content.includes('上塘村')); }
    assert.throws(() => db.prepare('UPDATE split_snapshots SET source_hash = ? WHERE id = ?').run('tamper', snap.id), /不可修改/);
  });
  ok('剧情先识别完整事件再组段，已确认段数与事件边界一起冻结', () => {
    assert.equal(snap.grouping.version, 'scene-beats-v1'); assert.equal(snap.grouping.requestedCount, 2); assert.equal(snap.blocks.length, 2);
    assert.deepEqual(snap.blocks.flatMap(block => block.beatIds), snap.facts.beats.map(beat => beat.id));
    assert.deepEqual(snap.blocks.map(block => block.text).join(''), original);
    assert.ok(api.loadSplitSnapshot(snap.id,true).facts.blocks.every(block=>!block.userEdited), '未编辑的规划不能成为人工删改事件的凭证');
    assert.ok(job.drafts.every(draft => draft.shots.every(shot => shot.beatIds?.length)));
  });
  ok('生成完成即自动落库为新的一套，任务标记已写入', () => {
    assert.equal(job.applied, true);
    assert.equal(job.applyError, null);
    assert.ok(job.applyResult, '任务应带回写入结果');
    assert.equal(job.applyResult.created, snap.blocks.length);
    const set = db.prepare('SELECT is_active FROM segment_sets WHERE id = ?').get(job.applyResult.setId);
    assert.equal(set.is_active, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM segments WHERE set_id = ?').get(job.applyResult.setId).n, snap.blocks.length);
  });
  // 检查层：用资产描述把「资产库里没有的名字」判成已有资产的别名，并绑定到点名它的镜头
  const sceneAsset = snap.assets.find((asset) => asset.type === 'scene' && asset.versionId && asset.versionHash);
  checkMatches = (payload) => ({
    matches: payload.names.map((item) => ({ name: item.name, assetId: item.name === '教室' ? sceneAsset.id : null })),
  });
  const checked = await api.applySplitChecked({ episodeId: epId, durationTarget: 15, mode: 'new', snapshotId: snap.id, items: job.drafts });
  ok('检查层命中别名后写回资产、绑定镜头并清掉缺失提醒', () => {
    assert.equal(checked.check.status, 'ok');
    assert.deepEqual(checked.check.matched.map((item) => item.name), ['教室']);
    const aliases = JSON.parse(db.prepare('SELECT aliases FROM assets WHERE id = ?').get(sceneAsset.id).aliases);
    assert.ok(aliases.includes('教室'));
    const segments = db.prepare('SELECT id, missing_assets FROM segments WHERE set_id = ? ORDER BY seq').all(checked.setId);
    assert.ok(segments.every((segment) => !JSON.parse(segment.missing_assets).includes('教室')));
    const bound = db.prepare(
      `SELECT COUNT(*) AS n FROM shot_assets sa JOIN shots sh ON sh.id = sa.shot_id WHERE sh.segment_id = ? AND sa.asset_version_id = ?`,
    ).get(segments[0].id, sceneAsset.versionId).n;
    assert.ok(bound > 0, '命中别名的资产应挂到点名它的镜头上');
  });
  api.removeAssetAlias(sceneAsset.id, '教室');
  checkMatches = null;
  ok('删除别名后资产库不再认这个名字', () => {
    assert.equal(JSON.parse(db.prepare('SELECT aliases FROM assets WHERE id = ?').get(sceneAsset.id).aliases).includes('教室'), false);
    assert.equal(api.isGenericName('他'), true);
    assert.equal(api.isGenericName('陆景行'), false);
  });
  const characterAsset = snap.assets.find((asset) => asset.type === 'character' && asset.versionId && asset.versionHash);
  checkMatches = (payload) => ({
    matches: payload.names.map((item) => ({ name: item.name, assetId: characterAsset.id })),
  });
  const mismatched = await api.applySplitChecked({ episodeId: epId, durationTarget: 15, mode: 'new', snapshotId: snap.id, items: job.drafts });
  ok('类型不一致的命中不会写别名', () => {
    assert.equal(mismatched.check.matched.length, 0);
    assert.ok(mismatched.check.unresolved.includes('教室'));
    assert.equal(JSON.parse(db.prepare('SELECT aliases FROM assets WHERE id = ?').get(characterAsset.id).aliases).includes('教室'), false);
  });
  checkMatches = () => { throw new Error('模拟判定失败'); };
  const degraded = await api.applySplitChecked({ episodeId: epId, durationTarget: 15, mode: 'new', snapshotId: snap.id, items: job.drafts });
  checkMatches = null;
  ok('判定失败不阻塞落库，缺失保留并带回 warning', () => {
    assert.equal(degraded.check.status, 'failed');
    assert.match(degraded.check.warning, /模拟判定失败/);
    const segments = db.prepare('SELECT missing_assets FROM segments WHERE set_id = ?').all(degraded.setId);
    assert.ok(segments.some((segment) => JSON.parse(segment.missing_assets).includes('教室')));
  });
  const appliedInput = { episodeId: epId, durationTarget: 15, mode: 'new', snapshotId: snap.id, items: job.drafts };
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
  const rows = db.prepare('SELECT id, split_snapshot_id, source_index FROM segments WHERE set_id = ? ORDER BY seq').all(result.setId);
  ok('来源、人物资产版本和复核指纹均真实落库，旧套保留', () => {
    assert.equal(countSets(), originalSets + 1); assert.equal(rows.length, snap.blocks.length);
    for (const [i, row] of rows.entries()) { assert.equal(row.split_snapshot_id, snap.id); assert.equal(row.source_index, i + 1); }
    const detail = api.getSegmentDetail(rows[0].id); assert.ok(detail.provenance.sourceText.includes('陆景行'));
    const bindings = db.prepare('SELECT DISTINCT av.asset_id FROM shot_assets sa JOIN asset_versions av ON av.id=sa.asset_version_id JOIN shots sh ON sh.id=sa.shot_id WHERE sh.segment_id = ?').all(rows[0].id);
    assert.deepEqual(bindings.map(b => b.asset_id), ['ast_lin_shen']);
    const sourceRows = db.prepare('SELECT scene_id, entity_ids_json, source_span_ids_json, beat_ids_json FROM shots WHERE segment_id=?').all(rows[0].id);
    assert.ok(sourceRows.every(r => r.scene_id && JSON.parse(r.entity_ids_json).length && JSON.parse(r.source_span_ids_json).length && JSON.parse(r.beat_ids_json).length));
    const markdown = api.buildShotsMarkdown(epId, 15);
    assert.ok(markdown.text.includes('| 依据 |') && markdown.text.includes('依据编号：'), '导出应带每镜依据');
  });
  const current = api.getSegmentDetail(rows[0].id);
  api.saveSegment(current.id, { ...current, carryOut: '陆景行在教室座位翻书。' });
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
  shotProblemSeq = 1;
  const partialSnap = await prepare();
  const partialJob = await waitJob(api.startSplitJob({ ...input, snapshotId: partialSnap.id, facts: partialSnap.facts }).jobId);
  shotProblemSeq = null;
  ok('有不合格段落时也自动另存可写草稿，不再等确认', () => {
    assert.equal(partialJob.errors.length, 0);
    assert.equal(partialJob.drafts.length, partialSnap.blocks.length);
    assert.equal(partialJob.applied, true);
    assert.equal(partialJob.applyError, null);
    assert.equal(partialJob.applyResult.created, partialSnap.blocks.length - 1);
    assert.match(partialJob.applyResult.setLabel, /草稿（1\/2 段）/);
    const task = api.listTasks().tasks.find((item) => item.id === partialJob.id);
    assert.ok(task, '任务页应能看到这次拆镜');
    assert.equal(task.applied, true);
    assert.match(task.detail, /已存入/);
  });
  const partialBoard = api.getShotsBoard(epId, 15, partialJob.applyResult.setId);
  ok('分镜页能看到没写入的段与原因', () => {
    assert.equal(partialBoard.pending.length, 1);
    assert.equal(partialBoard.pending[0].sourceIndex, 1);
    assert.ok(partialBoard.pending[0].reason);
  });
  assert.ok(partialBoard.activeSetId, '部分写入后应有一套可打开的分镜');
  const regeneratedSegmentId = await api.regenerateSetSegment(partialBoard.activeSetId, 1);
  const filledBoard = api.getShotsBoard(epId, 15, partialBoard.activeSetId);
  ok('分镜页补生成后插回原套且顺序正确', () => {
    assert.equal(filledBoard.pending.length, 0);
    assert.equal(filledBoard.segments.length, partialSnap.blocks.length);
    const layout = db
      .prepare('SELECT id, seq, source_index FROM segments WHERE set_id = ? ORDER BY seq')
      .all(partialBoard.activeSetId);
    assert.deepEqual(layout.map((row) => row.source_index), [1, 2]);
    assert.equal(layout[0].id, regeneratedSegmentId);
    assert.deepEqual(filledBoard.segments.map((segment) => segment.seq), [1, 2]);
    const refreshed = api.listTasks().tasks.find((item) => item.id === partialJob.id);
    assert.ok(refreshed);
    assert.ok(!refreshed.detail.includes('待处理'), refreshed.detail);
  });
  repairOnceSeq = 1;
  const repairSnap = await prepare();
  const repairCallsFrom = calls.length;
  const repairJob = await waitJob(api.startSplitJob({ ...input, snapshotId: repairSnap.id, facts: repairSnap.facts }).jobId);
  ok('校验没过时自动带原因修正一次，第二次通过后正常写入', () => {
    assert.equal(repairJob.errors.length, 0);
    assert.equal(repairJob.drafts.length, repairSnap.blocks.length);
    assert.ok(repairJob.drafts.every((draft) => draft.problem === null), '修正后不应留问题段');
    assert.equal(repairJob.runs.find((run) => run.seq === 1).attempts, 2);
    const repairCall = calls.slice(repairCallsFrom).find((call) => String(call.messages?.[1]?.content).includes('【上一次输出未通过校验】'));
    assert.ok(repairCall, '自动修正应带上一次的校验原因');
    assert.match(repairCall.messages[1].content, /模型给了 \d+ 镜/);
    assert.equal(repairJob.applied, true);
  });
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
  const segmentsBeforeModes = db.prepare('SELECT COUNT(*) AS n FROM segments WHERE split_snapshot_id IS NOT NULL').get().n;
  const modeSkills = ['shot-split', 'shot-split-wuxi', 'shot-split-h3'];
  const modeTargets = [8, 10, 12, 15, 20, 30];
  for (const skill of modeSkills) {
    api.activateSkill('shot-split', skill);
    for (const target of modeTargets) {
      const modeInput = { ...input, durationTarget: target, count: 1, performanceMode: 'chibi', dialogueMode: 'adapt', combat: true };
      const preview = await api.prepareSplitSnapshot({ ...modeInput, requestId: crypto.randomUUID() });
      const generated = await waitJob(api.startSplitJob({ ...modeInput, snapshotId: preview.id, facts: preview.facts }).jobId);
      assert.equal(generated.drafts.length, 1, JSON.stringify(generated.errors));
      assert.equal(generated.drafts[0].problem, null, JSON.stringify(generated.drafts[0].issues));
      assert.equal(generated.applyResult?.created, 1, JSON.stringify(generated.applyError));
    }
  }
  ok(`${modeSkills.length} 套技能均通过全部时长档完整分析、生成及保存，多模式保持一致`, () => assert.equal(db.prepare('SELECT COUNT(*) AS n FROM segments WHERE split_snapshot_id IS NOT NULL').get().n, segmentsBeforeModes + modeSkills.length * modeTargets.length));
  // 已存在的 schema 2 快照没有事件字段；新逻辑仍须能保存它。
  const legacySnapshot=Object.assign(structuredClone(api.loadSplitSnapshot(snap.id,true)),{id:'legacy_schema_2',schemaVersion:2});
  delete legacySnapshot.grouping; delete legacySnapshot.facts.beats;
  for(const block of [...legacySnapshot.blocks,...legacySnapshot.facts.blocks]) delete block.beatIds;
  const {planHash:ignoredLegacyHash,...legacyFields}=legacySnapshot; legacySnapshot.planHash=hashFields(legacyFields);
  db.prepare('INSERT INTO split_snapshots(id,episode_id,source_hash,snapshot_json,sealed,created_at) VALUES(?,?,?,?,1,?)').run(legacySnapshot.id,epId,legacySnapshot.sourceHash,JSON.stringify(legacySnapshot),Date.now());
  const legacyItems=job.drafts.map(draft=>{const item=structuredClone(draft);item.snapshotId=legacySnapshot.id;for(const shot of item.shots)delete shot.beatIds;return item;});
  const legacySaved=api.applySplit({...appliedInput,snapshotId:legacySnapshot.id,items:legacyItems});
  ok('schema 2旧快照无事件字段时仍能保存',()=>assert.equal(db.prepare('SELECT COUNT(*) AS n FROM segments WHERE set_id=?').get(legacySaved.setId).n,job.drafts.length));
  analysisOverride = input => {
    const body=input.source.filter(span=>span.kind==='body');let scene='classroom';
    const beats=body.map((span,index)=>{if(span.text.includes('走廊'))scene='hallway';return{id:'event_'+index,sceneId:scene,kind:'action',sourceSpanIds:[span.id],entityIds:['hero'],event:span.text,openingState:span.text,closingState:span.text}});
    return {scenes:['classroom','hallway'].map((id,index)=>({id,location:index?'走廊':'教室',time:null,sourceSpanIds:beats.filter(beat=>beat.sceneId===id).flatMap(beat=>beat.sourceSpanIds),status:'source'})),entities:[{id:'hero',name:'陆景行',aliases:[],type:'character',sourceSpanIds:body.map(span=>span.id)}],beats};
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
  analysisOverride=input=>{
    const body=input.source.filter(span=>span.kind==='body');
    return {scenes:[{id:'food_hall',location:'食坊',time:null,sourceSpanIds:[body[0].id],status:'source'}],entities:[{id:'hero',name:'陆景行',aliases:[],type:'character',sourceSpanIds:body.map(span=>span.id)}],beats:body.map((span,index)=>({id:'food_event_'+index,sceneId:'food_hall',kind:'action',sourceSpanIds:[span.id],entityIds:['hero'],event:span.text,openingState:null,closingState:null}))};
  };
  setSource('陆景行走出教室。随后跟着人流快步走向食坊。');
  const repairedPreview=await api.prepareSplitSnapshot({...input,count:1,requestId:crypto.randomUUID()});
  ok('剧情模型识别食坊但漏绑对应坐标时，本地按同场景事件补齐而不重新请求模型',()=>{
    const foodSpan=repairedPreview.spans.find(span=>span.text.includes('食坊'));
    const scene=repairedPreview.facts.scenes.find(item=>item.id==='food_hall');
    const place=repairedPreview.facts.entities.find(item=>item.name==='食坊');
    assert.ok(foodSpan);assert.ok(scene.sourceSpanIds.includes(foodSpan.id));assert.ok(place.sourceSpanIds.includes(foodSpan.id));
  });
  analysisOverride=()=>({scenes:[],entities:[],beats:[]});
  const draftsBeforeFailure=db.prepare('SELECT COUNT(*) AS n FROM split_snapshots WHERE sealed = 0').get().n;
  await assert.rejects(api.prepareSplitSnapshot({...input,requestId:crypto.randomUUID()}),/剧情分析|剧情分段/);
  ok('分析失败不再保留没有入口的规划草稿',()=>{
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots WHERE sealed = 0').get().n, draftsBeforeFailure);
  });
  analysisOverride=null;setSource(original);
  const selectedConfig = api.saveProvider({ name: '本次备用模型', kind: 'llm', baseUrl: 'http://127.0.0.1:19998/v1', model: 'provider-default', apiKey: 'alternate-test-key', params: { temperature: 0.65, maxTokens: 4096, timeoutMs: 1000 } });
  const alternateId = selectedConfig.providers.find(provider => provider.name === '本次备用模型').id;
  const missingConfig = api.saveProvider({ name: '缺密钥模型', kind: 'llm', baseUrl: 'http://127.0.0.1:19998/v1', model: 'no-key' });
  const missingId = missingConfig.providers.find(provider => provider.name === '缺密钥模型').id;
  const videoConfig = api.saveProvider({ name: '不能拆镜的视频模型', kind: 'video', baseUrl: 'http://127.0.0.1:19998/v1', model: 'video-only', apiKey: fakeKey });
  const videoId = videoConfig.providers.find(provider => provider.name === '不能拆镜的视频模型').id;
  const beforeInvalidModel = calls.length;
  for (const llm of [{providerId:'missing',model:'custom'}, {providerId:missingId,model:'custom'}, {providerId:videoId,model:'custom'}, {providerId:alternateId,model:''}, {providerId:alternateId,model:'x'.repeat(121)}, {providerId:'',model:'custom'}]) {
    await assert.rejects(api.prepareSplitSnapshot({...input,llm,requestId:crypto.randomUUID()}));
  }
  ok('无效、缺密钥及非文本模型在发起付费请求前拒绝',()=>assert.equal(calls.length,beforeInvalidModel));
  const bindingsBeforeSelection = api.getConfigView().bindings;
  const selectedInput = {...input, llm: {providerId:alternateId,model:'custom-for-this-split'}};
  const selectedPreview = await api.prepareSplitSnapshot({...selectedInput,requestId:crypto.randomUUID()});
  ok('本次可跨服务并指定模型名称，不改变全局绑定，预览只返回安全选择信息',()=>{
    assert.equal(calls.at(-1).model,'custom-for-this-split');assert.equal(calls.at(-1).temperature,0.65);assert.equal(calls.at(-1).max_tokens,4096);
    assert.equal(destinations.at(-1).url,'http://127.0.0.1:19998/v1/chat/completions');assert.equal(destinations.at(-1).authorization,'Bearer alternate-test-key');
    assert.deepEqual(selectedPreview.llm,selectedInput.llm);assert.deepEqual(api.getConfigView().bindings,bindingsBeforeSelection);
    assert.ok(!JSON.stringify(selectedPreview).includes('alternate-test-key'));
    assert.ok(!db.prepare('SELECT snapshot_json FROM split_snapshots WHERE id=?').get(selectedPreview.id).snapshot_json.includes('alternate-test-key'));
  });
  for (const llm of [{providerId,model:'custom-for-this-split'},{providerId:alternateId,model:'different-model'}]) {
    assert.throws(()=>api.startSplitJob({...selectedInput,llm,snapshotId:selectedPreview.id,facts:selectedPreview.facts}),/所选模型/);
    assert.equal(db.prepare('SELECT sealed FROM split_snapshots WHERE id=?').get(selectedPreview.id).sealed,0);
  }
  ok('预览后更换服务或模型会原子拒绝，必须重新分析后再生成',()=>assert.equal(db.prepare('SELECT sealed FROM split_snapshots WHERE id=?').get(selectedPreview.id).sealed,0));
  const oldBinding = bindingsBeforeSelection.find(binding=>binding.task==='shot-split');
  api.setBinding({task:'shot-split',providerId,model:'changed-after-selection',temperature:0.9});
  api.saveProvider({id:alternateId,name:'已改过默认值的备用模型',kind:'llm',baseUrl:'http://127.0.0.1:19999/v1',model:'changed-provider-default',params:{temperature:0.1}});
  const chosenCalls = calls.length;
  const selectedJob = await waitJob(api.startSplitJob({...selectedInput,snapshotId:selectedPreview.id,facts:selectedPreview.facts}).jobId);
  assert.equal(selectedJob.errors.length,0);
  await api.retrySplitJob(selectedJob.id,1);
  ok('本次生成和重试沿用已选模型与服务地址，不受后续设置变化影响',()=>{
    assert.equal(selectedJob.drafts.length,selectedPreview.blocks.length);
    assert.ok(calls.length>chosenCalls);
    for(let index=chosenCalls;index<calls.length;index++){
      assert.equal(calls[index].model,'custom-for-this-split');assert.equal(calls[index].temperature,0.65);
      assert.equal(destinations[index].url,'http://127.0.0.1:19998/v1/chat/completions');
    }
  });

  const videoProviderView = api.saveProvider({
    name: '模拟远端视频服务',
    kind: 'video',
    baseUrl: 'http://127.0.0.1:19996',
    model: 'video-test',
    apiKey: fakeKey,
    params: { videoMaxSeconds: 15, videoBackend: 'api' },
  });
  const videoProviderId = videoProviderView.providers.find(provider => provider.name === '模拟远端视频服务').id;
  api.setVideoProvider(videoProviderId);
  videoPollMode = 'fail';
  videoPosts = 0;
  acceptedPersistedBeforePoll = false;
  await assert.rejects(api.generateSegmentVideo(rows[0].id), /轮询|查询|中断/);
  const videoJob = db.prepare("SELECT id, status, output_json FROM jobs WHERE kind='video_gen' ORDER BY created_at DESC LIMIT 1").get();
  ok('远端视频已提交后轮询失败，任务号先落库且任务页可找回', () => {
    assert.equal(videoPosts, 1);
    assert.equal(videoJob.status, 'failed');
    assert.equal(JSON.parse(videoJob.output_json).providerTaskId, 'remote_video_task_1');
    assert.equal(acceptedPersistedBeforePoll, true);
    assert.equal(api.listTasks().tasks.find(task => task.id === videoJob.id).canRecover, true);
  });
  videoPollMode = 'succeed';
  await api.recoverVideoJob(videoJob.id);
  ok('找回原任务只轮询并下载，不会再次 POST 或重复扣费', () => {
    assert.equal(videoPosts, 1);
    assert.equal(db.prepare("SELECT status FROM jobs WHERE id=?").get(videoJob.id).status, 'succeeded');
    assert.equal(db.prepare("SELECT provider_task_id FROM outputs WHERE job_id=?").get(videoJob.id).provider_task_id, 'remote_video_task_1');
  });
  stallShot=true;
  const stalledAt=Date.now();const timedOut=await api.retrySplitJob(selectedJob.id,1);stallShot=false;
  ok('单段生成遵守本次服务配置的超时，不再写死120秒',()=>{assert.ok(timedOut.errors.some(error=>error.seq===1&&error.message.includes('1 秒')));assert.ok(Date.now()-stalledAt<5000);});
  await api.retrySplitJob(selectedJob.id,1);
  ok('分析与镜头生成都启用流式接收',()=>{for(let index=chosenCalls;index<calls.length;index++)assert.equal(calls[index].stream,true);});
  const probe=await api.testProvider(alternateId);
  ok('连接测试明确只验证短回复，并尊重服务温度和输出上限',()=>{assert.equal(probe.ok,true);assert.match(probe.message,/仅验证短回复/);assert.equal(calls.at(-1).temperature,0.1);assert.equal(calls.at(-1).max_tokens,4096);});
  for(const empty of ['', '  ', null]){probeReply=empty;assert.equal((await api.testProvider(alternateId)).ok,false);}
  probeReply='pong';probeFinish='length';assert.equal((await api.testProvider(alternateId)).ok,false);probeFinish='stop';
  ok('空正文、仅推理和截断回复不能被标记为连接测试通过',()=>assert.equal(probeFinish,'stop'));
  api.setBinding({task:'shot-split',providerId:oldBinding.providerId,model:oldBinding.overrideModel,temperature:oldBinding.overrideTemperature});
  holdRequest = true;
  const ready = new Promise(resolve => requestStarted = resolve);
  const cancelId = crypto.randomUUID();
  const draftsBeforeCancel=db.prepare('SELECT COUNT(*) AS n FROM split_snapshots WHERE sealed = 0').get().n;
  const pending = api.prepareSplitSnapshot({ ...input, requestId: cancelId });
  await ready; api.cancelSplitSnapshot(cancelId); await assert.rejects(pending, /取消/);
  holdRequest = false;
  ok('剧情分析可取消、草稿被清理且不会创建生成任务', () => {assert.equal(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='running'").get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots WHERE sealed = 0').get().n, draftsBeforeCancel);});
  // 相邻三集链路：引用的是原文事实，绝不读取旧分镜的 carryOut 当故事来源。
  const createEpisode = (id, seq, text) => db.prepare(`INSERT INTO episodes(id,project_id,seq,title,chapter_from,chapter_to,script_text,script_hash,screenplay_text,screenplay_hash,created_at,updated_at)
    VALUES(?,'prj_demo',?,?,1,1,?,?,?,?,?,?)`).run(id,seq,'承接测试'+seq,text,hashText(text),text,hashText(text),Date.now(),Date.now());
  const previousText='夜晚，陆景行在教室坐下。陆景行翻开书。';
  createEpisode('context_100',100,previousText);
  createEpisode('context_101',101,'陆景行继续翻书。陆景行轻轻点头。');
  createEpisode('context_102',102,'陆景行继续阅读。陆景行合上书。');
  let wantInheritance=true;
  analysisOverride=analysis=>{
    const body=analysis.source.filter(span=>span.kind==='body'),text=analysis.source.map(span=>span.text).join('\n');
    let location=text.includes('图书馆')?'图书馆':text.includes('教室')?'教室':null,time=text.includes('夜晚')?'夜晚':text.includes('隔天')?'隔天':null;
    const inheritedFrom={};
    if(wantInheritance&&!text.includes('隔天'))for(const fact of analysis.previousContext?.facts??[]){if(fact.kind==='location'&&!location){location=fact.value;inheritedFrom.location=fact.id;}if(fact.kind==='time'&&!time){time=fact.value;inheritedFrom.time=fact.id;}}
    return {scenes:[{id:'room',location,time,sourceSpanIds:body.map(span=>span.id),status:Object.keys(inheritedFrom).length?'inherited':location?'source':'unknown',...(Object.keys(inheritedFrom).length?{inheritedFrom}:{})}],
      entities:[{id:'hero',name:'陆景行',aliases:[],type:'character',sourceSpanIds:body.map(span=>span.id)}],
      beats:body.map((span,index)=>({id:'context_beat_'+index,sceneId:'room',kind:span.text.includes('回忆')?'memory':'action',sourceSpanIds:[span.id],entityIds:['hero'],event:span.text,openingState:span.text,closingState:span.text}))};
  };
  const contextInput=(id,extra={})=>({...input,episodeId:id,count:1,...extra});
  const previewContext=(id,extra={})=>api.prepareSplitSnapshot({...contextInput(id,extra),requestId:crypto.randomUUID()});
  const generateContext=async(id,preview,extra={})=>waitJob(api.startSplitJob({...contextInput(id,extra),snapshotId:preview.id,facts:preview.facts}).jobId);
  const saveContext=async(id,preview,generated)=>{
    assert.equal(generated.errors.length,0,JSON.stringify(generated.errors));
    assert.ok(generated.applyResult, '生成完成后应自动落库');
    assert.equal(generated.applyResult.created, generated.drafts.length);
    api.setActiveSegmentSet(generated.applyResult.setId);return generated.applyResult;
  };
  const priorPreview=await previewContext('context_100',{inheritPrevious:false});
  const priorGenerated=await generateContext('context_100',priorPreview,{inheritPrevious:false});
  const priorSaved=await saveContext('context_100',priorPreview,priorGenerated);
  const nextPreview=await previewContext('context_101');
  ok('前集原文结尾事实经完整保存后才可作为本集候选',()=>{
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
  const nextGenerated=await generateContext('context_101',nextPreview),nextSaved=await saveContext('context_101',nextPreview,nextGenerated);
  const nextRow=db.prepare('SELECT id FROM segments WHERE set_id=?').get(nextSaved.setId);
  ok('生成与保存后仍可预览前集出处',()=>{
    assert.equal(nextGenerated.errors.length,0);
    const detail=api.getSegmentDetail(nextRow.id);assert.equal(detail.provenance.priorContext.dependency.episodeId,'context_100');assert.equal(detail.provenance.sourceIssue,null);
  });
  const thirdPreview=await previewContext('context_102'),thirdGenerated=await generateContext('context_102',thirdPreview),thirdSaved=await saveContext('context_102',thirdPreview,thirdGenerated);
  const thirdRow=db.prepare('SELECT id,content_hash FROM segments WHERE set_id=?').get(thirdSaved.setId);
  db.prepare(`INSERT INTO outputs(id,job_id,episode_id,segment_id,kind,local_path,source_hash,created_at) VALUES('context_video',?,'context_102',?,'video','fixture-no-real-video.mp4',?,?)`).run(thirdGenerated.id,thirdRow.id,thirdRow.content_hash,Date.now());
  ok('连续继承保留最初原文出处，依赖链经中间集传递',()=>{
    assert.equal(thirdPreview.priorContext.dependency.episodeId,'context_101');assert.ok(thirdPreview.priorContext.facts.every(fact=>fact.episodeId==='context_100'));
    assert.equal(api.snapshotIssue(api.loadSplitSnapshot(thirdPreview.id,true)),null);
  });
  const optedOut=await previewContext('context_101',{inheritPrevious:false});
  wantInheritance=false;const unusedContext=await previewContext('context_101');wantInheritance=true;
  const updatePrior=text=>db.prepare('UPDATE episodes SET script_text=?,script_hash=?,screenplay_text=?,screenplay_hash=? WHERE id=?').run(text,hashText(text),text,hashText(text),'context_100');
  setSource(original+'\n无关集发生变化。');
  ok('无关集变化不污染已引用的承接链',()=>assert.equal(api.snapshotIssue(api.loadSplitSnapshot(thirdPreview.id,true)),null));setSource(original);
  updatePrior(previousText+'\n原文变更。');
  ok('前集原文变化传播到后两集，保存、视频与任务入口均提示失效',()=>{
    const current=api.loadSplitSnapshot(nextPreview.id,true),third=api.loadSplitSnapshot(thirdPreview.id,true);
    assert.match(api.snapshotIssue(current),/前集承接依据已失效/);assert.match(api.snapshotIssue(third),/第100集/);
    assert.throws(()=>api.applySplit({episodeId:'context_101',durationTarget:15,mode:'new',snapshotId:nextPreview.id,items: nextGenerated.drafts}),/前集承接依据已失效/);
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
  // 审阅移除后，直接改前集镜头文字不再有独立指纹可拦；这层校验随功能一起去掉。
  db.prepare('UPDATE segment_sets SET is_active=0 WHERE id=?').run(priorSaved.setId);
  ok('默认方案变化会使已引用的承接失效',()=>assert.match(api.snapshotIssue(api.loadSplitSnapshot(nextPreview.id,true)),/默认分镜方案/));
  db.prepare('UPDATE segment_sets SET is_active=1 WHERE id=?').run(priorSaved.setId);
  const originalNext=db.prepare('SELECT screenplay_text FROM episodes WHERE id=?').get('context_101').screenplay_text;
  db.prepare('UPDATE episodes SET script_text=?,script_hash=?,screenplay_text=?,screenplay_hash=? WHERE id=?').run('隔天，陆景行走进图书馆。',hashText('隔天，陆景行走进图书馆。'),'隔天，陆景行走进图书馆。',hashText('隔天，陆景行走进图书馆。'),'context_101');
  const explicitPlace=await previewContext('context_101');
  ok('本集明确转场与时间优先，前集教室只作未引用候选',()=>{assert.equal(explicitPlace.facts.scenes[0].location,'图书馆');assert.equal(explicitPlace.facts.scenes[0].time,'隔天');assert.equal(explicitPlace.facts.scenes[0].inheritedFrom,undefined)});
  db.prepare('UPDATE episodes SET script_text=?,script_hash=?,screenplay_text=?,screenplay_hash=? WHERE id=?').run(originalNext,hashText(originalNext),originalNext,hashText(originalNext),'context_101');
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
  await saveContext('memory_200',memoryPreview,memoryGenerated);
  const memoryContext=api.collectPreviousContext('memory_201',15,true);
  ok('前集以回忆结束时不把回忆地点当作下一集现实场景',()=>{assert.equal(memoryContext.facts.length,0);assert.match(memoryContext.note,/结尾为回忆/)});
  // 并发拆镜：让靠后的段先返回，验证乱序完成时的段号排序、进度记账与并发上限
  setSource('第8章 引气修炼\n隔天，陆景行来到教室。\n陆景行进入教室。\n陆景行坐下。\n陆景行翻开书本。\n陆景行望向门口。\n陆景行放下书。');
  const concInput = { ...input, count: 5 };
  const runConcurrent = async (limit) => {
    const cfg = api.loadConfig(); cfg.general.concurrency = limit; api.writeConfig(cfg);
    const snap = await api.prepareSplitSnapshot({ ...concInput, requestId: crypto.randomUUID() });
    inflight = 0; maxInflight = 0;
    shotDelay = async seq => { await new Promise(resolve => setTimeout(resolve, (6 - seq) * 20)); };
    const job = await waitJob(api.startSplitJob({ ...concInput, snapshotId: snap.id, facts: snap.facts }).jobId);
    shotDelay = null;
    return { job, peak: maxInflight, order: snap.blocks.map(block => block.index), snapshotId: snap.id };
  };
  const parallel = await runConcurrent(3);
  const serial = await runConcurrent(1);
  streamReasoning = true;
  const reasoned = await runConcurrent(2);
  streamReasoning = false;
  ok('并发拆镜乱序完成仍按段号有序落库，进度记满', () => {
    assert.ok(parallel.order.length >= 4, '并发用例需要至少 4 段');
    assert.deepEqual(parallel.job.drafts.map(d => d.seq), parallel.order);
    assert.deepEqual(serial.job.drafts.map(d => d.seq), serial.order);
    assert.equal(parallel.job.drafts.length, parallel.order.length);
    assert.equal(parallel.job.progress, 100);
    assert.deepEqual(parallel.job.errors, []);
  });
  ok('并发上限受通用设置约束：3 段真并行，1 段退回串行', () => {
    assert.ok(parallel.peak > 1 && parallel.peak <= 3, `峰值并发 ${parallel.peak}`);
    assert.equal(serial.peak, 1);
  });
  ok('每段留下耗时、思考量与正文字数，跑完可回看', () => {
    const runs = reasoned.job.runs;
    assert.deepEqual(runs.map(run => run.seq), reasoned.order);
    for (const run of runs) {
      assert.equal(run.status, 'done');
      assert.ok(run.durationMs !== null && run.durationMs >= 0, '应记下耗时');
      assert.equal(run.attempts, 1);
      assert.ok(run.reasoningChars > 0, '思考字数应被记录');
      assert.ok(run.contentChars > 0, '正文字数应被记录');
    }
  });
  ok('轻量运行态给出阶段与并发，不带快照全文', () => {
    const state = api.getSplitJobRun(reasoned.job.id);
    assert.equal(state.total, reasoned.order.length);
    assert.equal(state.done, reasoned.order.length);
    assert.equal(state.stage, 'done');
    assert.equal(state.concurrency, 2);
    assert.equal(state.runs.length, reasoned.order.length);
    assert.equal(state.snapshot, undefined);
    assert.equal(state.drafts, undefined);
  });
  ok('思考与正文分通道留存，并按段号挂上业务 key', () => {
    const session = api.listLlmStreams().find(item => item.key === `split:${reasoned.snapshotId}:${reasoned.order[0]}`);
    assert.ok(session, '应能按 key 找到这一段的流');
    assert.ok(session.reasoningChars > 0);
    assert.ok(session.reasoning.includes('先想一下场景'), '思考正文要留得住');
    assert.ok(session.chars > 0);
    assert.ok(session.text.includes('"shots"'), '正文与思考不能混在一起');
  });
  // 规划也进后台：不传 snapshotId/facts，调用立即返回，任务自己先规划再生成
  const bgStarted = api.startSplitJob({ ...input, count: 2, analyze: true });
  const early = api.getSplitJobRun(bgStarted.jobId);
  const bgJob = await waitJob(bgStarted.jobId);
  ok('analyze 模式立即返回，任务先后台规划再自动接生成', () => {
    assert.equal(early.stage, 'planning');
    assert.equal(early.total, 0);
    assert.equal(early.status, 'running');
    assert.ok(early.planning, '规划步应带实时进度');
    assert.equal(bgJob.status, 'succeeded');
    assert.equal(bgJob.drafts.length, 2);
    assert.equal(bgJob.applyResult?.created, 2);
    assert.equal(api.getSplitJobRun(bgStarted.jobId).stage, 'done');
  });
  analysisOverride=null;

  // 小说引擎：直接读 script_text，不需要剧本稿；专项资料只加载选中的条目。
  const novelText = '第1章 重逢\n雨夜里，林深站在门口。\n“你回来了。”她说。\n林深没有回答。';
  db.prepare('UPDATE episodes SET script_text = ?, script_hash = ?, screenplay_text = ?, screenplay_hash = ? WHERE id = ?')
    .run(novelText, hashText(novelText), '', null, epId);
  const novelInput = {
    ...input, engine: 'novel', durationTarget: 15,
    extensions: { genre: 'modern-romance', modules: ['model-beat'] },
  };
  const novelPrep = api.getSplitPreparation(epId, 15, 'novel');
  ok('小说引擎准备页给出原文统计与专项清单，不要求剧本稿', () => {
    assert.equal(novelPrep.engine, 'novel');
    assert.equal(novelPrep.source, 'novel');
    assert.equal(novelPrep.sourceStats.chapters, 1);
    assert.ok(novelPrep.sourceStats.dialogueChars > 0);
    assert.equal(novelPrep.extensions.filter((item) => item.kind === 'genre').length, 18);
    assert.equal(novelPrep.extensions.filter((item) => item.kind === 'module').length, 49);
    assert.ok(novelPrep.provides.includes('shots'));
    assert.ok(!novelPrep.provides.includes('combat'));
  });
  const novelSnap = await api.prepareSplitSnapshot({ ...novelInput, requestId: crypto.randomUUID() });
  ok('小说快照记录来源、技能与选中的专项资料', () => {
    assert.equal(novelSnap.engine, 'novel');
    assert.equal(novelSnap.source, 'novel');
    assert.equal(novelSnap.sourceText, novelText);
    assert.equal(novelSnap.skillLabel, '分镜拆分（小说）');
    assert.equal(novelSnap.extensions.genre, 'modern-romance');
    assert.deepEqual(novelSnap.extensions.modules, ['model-beat']);
    const raw = JSON.parse(db.prepare('SELECT snapshot_json FROM split_snapshots WHERE id = ?').get(novelSnap.id).snapshot_json);
    assert.ok(raw.extensions.text.includes('现代甜宠'), '选中题材正文应被冻结');
    assert.ok(!raw.skill.extensions, '整包专项目录不随快照落盘');
  });
  const novelJob = await waitJob(api.startSplitJob({ ...novelInput, snapshotId: novelSnap.id, facts: novelSnap.facts }).jobId);
  ok('小说引擎全链路生成、校验并自动落库', () => {
    assert.equal(novelJob.status, 'succeeded');
    assert.equal(novelJob.engine, 'novel');
    assert.equal(novelJob.drafts.length, novelSnap.blocks.length);
    assert.ok(novelJob.applyResult?.created > 0, novelJob.applyError ?? JSON.stringify(novelJob.drafts.map((draft) => draft.problem)));
    const generated = calls.find((call) => String(call.messages?.[0]?.content).includes('本次选中的专项资料'));
    assert.ok(generated, '生成提示词应带专项资料');
    assert.ok(generated.messages[0].content.includes('现代甜宠'));
    assert.ok(generated.messages[0].content.includes('人物高光'), '选中 model-beat 应自动补父模块 hero-moment');
    const rows = db.prepare('SELECT COUNT(*) AS n FROM segments WHERE episode_id = ? AND source_kind = ?').get(epId, 'novel');
    assert.ok(rows.n > 0, '落库段落应标记为小说来源');
  });
  db.prepare('UPDATE episodes SET script_text = ?, script_hash = ?, screenplay_text = ?, screenplay_hash = ? WHERE id = ?')
    .run(original, hashText(original), original, hashText(original), epId);

  ok('删除项目时新快照及分镜来源外键可正确级联', () => { db.prepare('DELETE FROM projects WHERE id = ?').run('prj_demo'); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM split_snapshots').get().n, 0); assert.deepEqual(db.pragma('foreign_key_check'), []); });
  console.log(`拆镜机制集成验证：${checks} 项通过；未访问用户数据或真实模型。`);
} finally {
  api?.closeDatabase();
  // 只清理当前测试通过 mkdtemp 创建的、位于工作区 .tmp 内的目录。
  if (path.dirname(scratch) === tmpRoot && path.basename(scratch).startsWith('split-test-')) rmSync(scratch, { recursive: true, force: true });
}
