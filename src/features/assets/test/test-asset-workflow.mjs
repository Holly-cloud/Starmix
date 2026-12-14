// 真实主进程模块、独立数据库/配置/媒体目录；所有网络均为进程内模拟。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { seedDemo } from '../../../../db/seed.mjs';
import { compileAssetPromptDraft } from '../generate/main/prompt-core.mjs';
import { assetVersionHash, hashText } from '../../../../db/lib/hash.mjs';

const root = process.cwd();
const modPath = (name) => {
  if (name === 'asset') return path.join(root, 'src/features/assets/index.ts');
  if (name === 'split/read') return path.join(root, 'src/features/storyboard/read.ts');
  if (name.startsWith('split/')) return path.join(root, 'src/features/storyboard/main', ({ 'shot-assets': 'store/shot-assets', apply: 'store/apply', shots: 'store/shots', 'split-check': 'check/split-check', 'split-plan': 'plan/split-plan', preparation: 'plan/preparation', 'prior-context': 'source/prior-context' }[name.slice(6)] ?? name.slice(6)) + '.ts');
  if (name === 'render/video-gen') return path.join(root, 'src/features/film/main/store/references.ts');
  if (name === 'project/screenplay') return path.join(root, 'src/features/writing/screenplay/main/screenplay.ts');
  if (name === 'creation-canvas/canvas') return path.join(root, 'src/features/canvas/main/canvas.ts');
  const [head, ...rest] = name.split('/');
  const bases = { core: 'src/platform/core', config: 'src/platform/config', updater: 'src/platform/updater', backend: 'src/platform/comfy', qa: 'src/qa', render: 'src/platform/render', project: 'src/features/writing/project/main' };
  return path.join(root, bases[head], rest.join('/') + '.ts');
};

const tmpRoot = path.join(root, '.tmp');
mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'asset-style-test-'));
process.env.STARMIX_DATA_DIR = scratch;
let api;
let calls = [];
let onSubmit;
let failSubmit = false;
let promptPayloadOverride;
let llmResponseOverride;
let onPromptResponse;
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log('  ok   ' + name); };
const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts) => {
  assert.ok(String(url).startsWith('http://127.0.0.1:19998/'), '测试禁止外部网络');
  if (String(url).endsWith('/chat/completions')) {
    const body = JSON.parse(opts.body); calls.push({ kind: 'llm', body });
    if (llmResponseOverride) return json(llmResponseOverride);
    const extract = body.messages[0].content.includes('genPrompt 仅写资产专属');
    if (extract) return json({ choices: [{ message: { content: '{"assets":[]}' } }] });
    if (body.messages[1].content.includes('场景四视图展开')) {
      return json({ choices: [{ message: { content: JSON.stringify({
        structure: '木构客栈大堂，进深约十二米，主入口在南侧，柜台与楼梯分列东西。',
        materials: '青砖地面、木柱与木柜台，灰墙和纸窗。',
        light: '傍晚西侧窗光斜入，主光来自西面，东侧偏暗。',
        views: {
          front: '从南侧大门向内平视，左侧是长柜台，右侧是木楼梯，正对尽头后门，方桌沿两侧排开。',
          top: '从上方斜俯，柜台呈 L 形围住西南角，方桌四组居中，东侧楼梯靠墙，南北两门相对。',
          back: '从后门方向回望南侧大门，左侧变为楼梯，右侧为柜台背面，天光从门洞透入。',
          'back-top': '从后门上方反向斜俯，可同时看到南北两门、四组方桌与两侧通道的完整边界。',
        },
      }) } }] });
    }
    const context = JSON.parse(body.messages[1].content.split('【本次资产上下文 JSON】\n')[1]);
    const keys = Object.keys(context.dimensions);
    const value = promptPayloadOverride ?? { details: [
      { dimension: keys[0], description: context.evidence[0].text, evidenceIds: ['description'] },
      { dimension: keys[1], description: '保留当前描述中明确的主体结构与可见方向，不移用其他资产造型。', evidenceIds: ['description'] },
    ], designs: context.allowDesignDetails ? [
      { dimension: keys[1], description: '较长的面部轮廓，眉峰平缓，与已记录的短发轮廓衔接。', reason: '只在未明确的五官结构维度提出方案，区别同类角色；不改身份与服装。' },
      { dimension: keys[4], description: '现有深色衣料以低光泽的织纹区分同类资产的材质响应。', reason: '细化已有衣料表面，不新增部件或挂饰。' },
    ] : [], unresolved: ['面部细节未见明确原文依据，新增内容需人工确认'] };
    onPromptResponse?.(); onPromptResponse = undefined;
    return json({ choices: [{ message: { content: JSON.stringify(value) } }] });
  }
  if (String(url).endsWith('/v1/api/generate')) {
    const body = JSON.parse(opts.body); calls.push({ kind: 'image', body });
    if (failSubmit) throw new Error('模拟服务暂时不可用');
    onSubmit?.(); onSubmit = undefined;
    return json({ id: 'fake_image_task' });
  }
  if (String(url).includes('/v1/api/result?')) return json({ status: 'succeeded', results: [{ url: 'http://127.0.0.1:19998/image.png' }] });
  if (String(url).endsWith('/image.png')) return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jzWQAAAAASUVORK5CYII=', 'base64'), { headers: { 'content-type': 'image/png' } });
  throw new Error('未模拟的请求 ' + url);
};
try {
  const bundle = await rolldown({ input: '\0asset-style-test', platform: 'node',
    external: id => id !== 'electron' && !id.startsWith('.') && !id.startsWith('\0') && !path.isAbsolute(id),
    plugins: [{ name: 'isolated-runtime',
      resolveId(id) { if (id === 'electron') return '\0electron-stub'; if (id === '\0asset-style-test') return id; },
      load(id) {
        if (id === '\0electron-stub') return `export const app={isPackaged:false,getAppPath:()=>${JSON.stringify(root)},getPath:()=>${JSON.stringify(scratch)}}; export const dialog={}; export const ipcMain={handle(){},on(){}}; export const shell={}; export const nativeTheme={themeSource:'system',shouldUseDarkColors:false}; export const nativeImage={createFromBuffer:()=>({getSize:()=>({width:0,height:0})})}; export class BrowserWindow {}`;
        if (id === '\0asset-style-test') return ['core/db', 'config/config', 'asset', 'split/shot-assets', 'split/read', 'project/projects', 'render/video-gen', 'creation-canvas/canvas', 'core/asset-image-events'].map(name => 'export * from ' + JSON.stringify(modPath(name)) + ';').join('\n');
      },
    }], logLevel: 'silent',
  });
  await bundle.write({ file: path.join(scratch, 'backend.mjs'), format: 'esm' }); await bundle.close();
  api = await import(pathToFileURL(path.join(scratch, 'backend.mjs')));
  const { db, migrated } = api.openDatabase(); seedDemo(db);
  // 资产按当前引擎取稿：剧本引擎优先剧本稿，小说引擎优先原文；两份都空才拒绝
  const demoScript = db.prepare("SELECT script_text FROM episodes WHERE id='ep_demo_01'").get().script_text;
  db.prepare("UPDATE episodes SET screenplay_text=?, screenplay_hash=? WHERE id='ep_demo_01'").run(demoScript, hashText(demoScript));
  check('来源状态按引擎选择首选稿', () => {
    assert.equal(api.getAssetSourceState('ep_demo_01', 'classic').sourceKind, 'screenplay');
    assert.equal(api.getAssetSourceState('ep_demo_01', 'novel').sourceKind, 'novel');
  });
  db.prepare("UPDATE episodes SET screenplay_text='', screenplay_hash=NULL WHERE id='ep_demo_01'").run();
  check('没有剧本稿时资产回退小说原文', () => {
    const source = api.getAssetSourceState('ep_demo_01', 'classic');
    assert.equal(source.ready, true);
    assert.equal(source.sourceKind, 'novel');
  });
  db.prepare("UPDATE episodes SET script_text='', script_hash=NULL WHERE id='ep_demo_01'").run();
  await assert.rejects(api.extractAssets('ep_demo_01'), /原文/);
  db.prepare("UPDATE episodes SET script_text=?, script_hash=? WHERE id='ep_demo_01'").run(demoScript, hashText(demoScript));
  db.prepare("UPDATE episodes SET screenplay_text=?, screenplay_hash=? WHERE id='ep_demo_01'").run(demoScript, hashText(demoScript));
  const projectId = db.prepare('SELECT id FROM projects LIMIT 1').get().id;
  // 画布资产节点换图要拿到同一资产的全部可用图片；fileExists 只认素材根里真实存在的文件。
  const linShenMedia = path.join(scratch, 'media', 'assets', 'lin_shen');
  mkdirSync(linShenMedia, { recursive: true });
  for (const name of ['front.png', 'side.png', 'injured_front.png']) writeFileSync(path.join(linShenMedia, name), '');
  check('画布资产节点按资产取到全部图片', () => {
    const images = api.listCreationCanvasAssetImages('ast_lin_shen');
    assert.deepEqual(images.map((image) => image.imageId).sort(), ['img_lin_front', 'img_lin_injured', 'img_lin_side']);
    assert.equal(images[0].imageId, 'img_lin_front', '主图排在最前');
    assert.ok(images.every((image) => image.assetId === 'ast_lin_shen' && image.imageUrl.startsWith('starmix-media://local/')));
    assert.deepEqual([...new Set(images.map((image) => image.versionId))].sort(), ['av_lin_shen_01', 'av_lin_shen_02']);
    assert.throws(() => api.listCreationCanvasAssetImages('missing'), /资产不存在/);
    rmSync(path.join(linShenMedia, 'side.png'));
    assert.equal(api.listCreationCanvasAssetImages('ast_lin_shen').length, 2, '文件缺失的图片不返回');
    writeFileSync(path.join(linShenMedia, 'side.png'), '');
  });
  const versionId = 'av_lin_shen_01';
  const styleA = { medium: 'anime', world: '架空古代书院', visual: '青灰与赭石，柔和赛璐璐光影', avoid: '现代建筑，霓虹灯，塑料质感' };
  const styleB = { ...styleA, medium: 'ink', visual: '宣纸肌理，淡墨层次' };
  let state = api.getProjectAssetStyle(projectId);
  let unconfiguredPreviewError = null;
  await api.previewAssetImage(versionId).catch((error) => { unconfiguredPreviewError = error; });
  check('新增迁移保留旧数据且不会指定默认画风', () => {
    assert.ok(migrated.some(name => name.startsWith('0014')));
    assert.equal(state.configured, false); assert.equal(state.hash, '');
    assert.equal(api.getAssetDetail('ast_lin_shen').images[0].styleStatus, 'unconfigured');
    assert.match(String(unconfiguredPreviewError), /确定画风/);
    assert.equal(calls.length, 0);
  });
  // 演示夹具仍使用早期的提示词字段名；本工作流采用实际主进程的内容指纹。
  const fixtureHash = assetVersionHash(db.prepare('SELECT description, gen_prompt FROM asset_versions WHERE id=?').get(versionId));
  db.prepare('UPDATE asset_versions SET content_hash=? WHERE id=?').run(fixtureHash, versionId);
  db.prepare('UPDATE asset_images SET version_content_hash=? WHERE asset_version_id=?').run(fixtureHash, versionId);
  assert.throws(() => api.updateProjectAssetStyle(projectId, { ...styleA, medium: 'custom', visual: '' }, ''), /必|填写/);
  state = api.updateProjectAssetStyle(projectId, styleA, state.hash);
  check('保存项目方向，旧图待核对；其他项目相互独立', () => {
    assert.equal(state.configured, true); assert.ok(state.hash);
    const detail = api.getAssetDetail('ast_lin_shen');
    assert.ok(detail.images.every(image => image.styleStatus === 'unverified' && image.stale));
    assert.equal(detail.versions[0].staleImages, detail.images.filter(i => i.versionId === detail.versions[0].id).length);
    const other = api.createProject({ name: '无关项目' });
    assert.equal(api.getProjectAssetStyle(other.id).hash, '');
    assert.throws(() => api.updateProjectAssetStyle(projectId, styleB, ''), /已被修改/);
  });
  const originalPrompt = db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt;
  const preview = await api.previewAssetImage(versionId, 'sheet');
  const allAssetPreviews = [];
  for (const asset of api.listAssets(projectId)) {
    const detail = api.getAssetDetail(asset.id);
    allAssetPreviews.push({ detail, preview: await api.previewAssetImage(detail.versions[0].id, 'sheet') });
  }
  const portraitPreview = await api.previewAssetImage(versionId, 'portrait');
  check('三类资产共享方向，预览不出图也不创建任务', () => {
    for (const { detail, preview: p } of allAssetPreviews) {
      assert.ok(p.prompt.includes(styleA.world) && p.prompt.includes(styleA.visual) && p.prompt.includes(styleA.avoid));
      assert.ok(p.prompt.includes(detail.versions[0].description));
    }
    assert.equal(portraitPreview.aspectRatio, '3:4');
    assert.equal(calls.length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='image_gen'").get().n, 0);
    assert.equal(db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt, originalPrompt);
  });
  await assert.rejects(api.generateAssetImage(versionId, 'portrait', preview.fingerprint), /重新预览/);
  await assert.rejects(api.generateAssetImage(versionId, 'sheet', ''), /重新预览/);
  api.renameAsset('ast_lin_shen', '林深新名字');
  await assert.rejects(api.generateAssetImage(versionId, 'sheet', preview.fingerprint), /重新预览/);
  api.renameAsset('ast_lin_shen', '林深');
  state = api.updateProjectAssetStyle(projectId, styleB, state.hash);
  await assert.rejects(api.generateAssetImage(versionId, 'sheet', preview.fingerprint), /重新预览/);
  check('模式、名称和全局风格变化会拦截旧预览，调用服务前就终止', () => assert.equal(calls.length, 0));
  api.saveProvider({ name: '模拟图像服务', kind: 'image', baseUrl: 'http://127.0.0.1:19998', model: 'test-image', apiKey: 'not-a-real-key' });
  const config = api.saveProvider({ name: '模拟文字服务', kind: 'llm', baseUrl: 'http://127.0.0.1:19998/v1', model: 'test-text', apiKey: 'not-a-real-key' });
  const llmId = config.providers.find(p => p.kind === 'llm').id;
  for (const task of ['asset-extract', 'asset-prompt', 'scene-four-view']) api.setBinding({ task, providerId: llmId, model: 'test-text', temperature: 0.2 });
  // 模拟已存在的用户技能覆盖：不要求旧模板加入新变量。
  for (const skill of ['asset-prompt', 'asset-extract']) {
    const dir = path.join(scratch, 'skills', skill); mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'system.md'), '旧版用户技能：固定使用真人写实风格。');
  }
  await api.regenerateAssetPrompt(versionId);
  await api.extractAssets('ep_demo_01');
  check('抽取和重写都收到项目方向，技能覆盖也无法绕过应用约束', () => {
    for (const call of calls.filter(c => c.kind === 'llm')) {
      assert.ok(call.body.messages[0].content.includes(styleB.visual));
      assert.ok(call.body.messages[0].content.includes(styleB.world));
      assert.ok(call.body.messages[0].content.includes('旧版用户技能'));
      assert.ok(call.body.messages[0].content.includes('优先于技能中固定的画风'));
    }
    assert.equal(db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt, originalPrompt);
  });
  const p2 = await api.previewAssetImage(versionId, 'sheet');
  const generated = await api.generateAssetImage(versionId, 'sheet', p2.fingerprint);
  const newest = generated.images.toSorted((a, b) => b.createdAt - a.createdAt)[0];
  const job = db.prepare("SELECT * FROM jobs WHERE kind='image_gen' ORDER BY created_at DESC LIMIT 1").get();
  check('实际请求等于预览，任务和图片记录冻结风格，媒体写入独立目录', () => {
    const sent = calls.find(c => c.kind === 'image').body;
    assert.equal(sent.prompt, p2.prompt); assert.equal(sent.aspectRatio, '16:9'); assert.equal(sent.imageSize, '1K');
    assert.deepEqual(sent.images, []);
    assert.equal(job.status, 'succeeded');
    const input = JSON.parse(job.input_json);
    assert.deepEqual(input.style, styleB); assert.equal(input.styleHash, state.hash); assert.equal(input.previewFingerprint, p2.fingerprint);
    assert.equal(newest.styleStatus, 'current'); assert.equal(newest.stale, false);
    assert.equal(db.prepare('SELECT asset_style_hash FROM asset_images WHERE id=?').get(newest.id).asset_style_hash, state.hash);
    assert.ok(existsSync(path.join(scratch, 'media', newest.filePath)));
  });
  const legacyImage = generated.images.find(i => i.id === 'img_lin_side');
  api.confirmAssetImageStyle(legacyImage.id, state.hash);
  check('旧图支持人工确认；确认风格不掩盖文字不一致', () => {
    assert.equal(api.getAssetDetail('ast_lin_shen').images.find(i => i.id === legacyImage.id).styleStatus, 'current');
    const description = db.prepare('SELECT description FROM asset_versions WHERE id=?').get(versionId).description;
    api.updateAssetVersion(versionId, { isLocked: false });
    api.updateAssetVersion(versionId, { description: description + '，眼角有旧伤' });
    api.confirmAssetImageStyle(legacyImage.id, state.hash);
    assert.equal(api.getAssetDetail('ast_lin_shen').images.find(i => i.id === legacyImage.id).stale, true);
    api.updateAssetVersion(versionId, { description });
  });
  const promoteTarget = generated.images.find(i => !i.isPrimary);
  api.setPrimaryAssetImage(promoteTarget.id);
  api.setActiveAssetVersion('ast_lin_shen', promoteTarget.versionId);
  check('右键设主图：这张图排到第一，列表封面跟着换', () => {
    const promoted = api.getAssetDetail('ast_lin_shen');
    assert.equal(promoted.images[0].id, promoteTarget.id);
    assert.equal(promoted.images[0].isPrimary, true);
    assert.equal(promoted.images.filter(i => i.versionId === promoteTarget.versionId && i.isPrimary).length, 1, '同一造型只留一张主图');
    assert.equal(api.listAssets(projectId).find(a => a.name === '林深').coverUrl, 'starmix-media://local/' + promoteTarget.filePath);
  });
  const p3 = await api.previewAssetImage(versionId, 'portrait');
  onSubmit = () => { state = api.updateProjectAssetStyle(projectId, styleA, state.hash); };
  const inflight = await api.generateAssetImage(versionId, 'portrait', p3.fingerprint);
  const inflightImage = inflight.images.find(i => !generated.images.some(old => old.id === i.id));
  check('生成途中更改风格，完成图仍记原方向并标为风格已变', () => {
    assert.equal(inflightImage.styleStatus, 'changed');
    assert.equal(inflightImage.stale, true);
    assert.equal(inflightImage.role, 'front');
    assert.throws(() => api.confirmAssetImageStyle(newest.id, p3.style.hash), /全局风格已变化/);
    assert.equal(inflight.images.find(i => i.id === inflightImage.id).isPrimary, true, '最新生成的图接替主图');
    assert.equal(inflight.images.find(i => i.id === newest.id).isPrimary, false, '旧图让出主图');
    assert.equal(api.listAssets(projectId).find(a => a.name === '林深').coverUrl, 'starmix-media://local/' + inflightImage.filePath, '列表封面跟着换到新图');
    const segmentId = db.prepare('SELECT id FROM segments LIMIT 1').get().id;
    const refs = api.previewSegmentReferences(segmentId);
    assert.equal(refs.groups.flatMap(group => group.images).find(image => image.id === newest.id).staleReason, 'style_changed');
  });
  failSubmit = true;
  const p4 = await api.previewAssetImage(versionId, 'sheet');
  await assert.rejects(api.generateAssetImage(versionId, 'sheet', p4.fingerprint), /模拟服务/);
  check('服务失败保留失败任务，既有图片不受影响', () => {
    assert.equal(db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='image_gen' AND status='failed'").get().n, 1);
    assert.equal(api.getAssetDetail('ast_lin_shen').images.length, inflight.images.length);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  });
  const peerId = api.createAsset({ projectId, episodeId: 'ep_demo_01', type: 'character', name: '张铁柱', description: '短而宽的脸部轮廓，肩背宽厚，穿无徽记的深色常服。' });
  const otherProject = db.prepare("SELECT id FROM projects WHERE name='无关项目'").get().id;
  api.createAsset({ projectId: otherProject, episodeId: 'ep_demo_01', type: 'character', name: '外部角色', description: '只属于另一项目的角色，不应被用来对照。' });
  const beforeDraft = db.prepare('SELECT description,gen_prompt FROM asset_versions WHERE id=?').get(versionId);
  const draft = await api.prepareAssetPromptDraft(versionId, true);
  check('丰富草稿提供原文与同类资产，默认文本不包含未选择的美术建议', () => {
    assert.ok(draft.evidence.some(e => e.kind === 'excerpt'));
    assert.ok(draft.peers.some(p => p.id === peerId));
    assert.ok(!draft.peers.some(p => p.name === '外部角色'));
    assert.equal(draft.designs.length, 2);
    assert.ok(!draft.prompt.includes(draft.designs[0].description));
    assert.ok(draft.prompt.includes(beforeDraft.description));
    assert.deepEqual(db.prepare('SELECT description,gen_prompt FROM asset_versions WHERE id=?').get(versionId), beforeDraft);
    assert.equal(calls.filter(c => c.kind === 'llm').at(-1).body.max_tokens, 8192);
  });
  const accepted = compileAssetPromptDraft(draft.details, [draft.designs[0]]);
  api.updateAssetVersion(versionId, { genPrompt: accepted, promptSourceFingerprint: draft.sourceFingerprint });
  check('人工选择的建议标明非原文事实，保存不修改资产事实或创建生图任务', () => {
    assert.equal(db.prepare('SELECT description FROM asset_versions WHERE id=?').get(versionId).description, beforeDraft.description);
    assert.ok(api.getAssetDetail('ast_lin_shen').versions[0].genPrompt.includes('非原文事实'));
    assert.throws(() => api.updateAssetVersion(versionId, { genPrompt: '不应写入', promptSourceFingerprint: draft.sourceFingerprint }), /重新展开/);
    assert.equal(db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt, accepted);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='image_gen'").get().n, 3);
  });
  const peerDraft = await api.prepareAssetPromptDraft(versionId, false);
  api.renameAsset(peerId, '张铁柱改名');
  assert.throws(() => api.updateAssetVersion(versionId, { genPrompt: peerDraft.prompt, promptSourceFingerprint: peerDraft.sourceFingerprint }), /同类资产/);
  const originalSource = db.prepare("SELECT screenplay_text FROM episodes WHERE id='ep_demo_01'").get().screenplay_text;
  onPromptResponse = () => db.prepare("UPDATE episodes SET screenplay_text=screenplay_text||'新补充内容' WHERE id='ep_demo_01'").run();
  await assert.rejects(api.prepareAssetPromptDraft(versionId, false), /原文/);
  db.prepare("UPDATE episodes SET screenplay_text=? WHERE id='ep_demo_01'").run(originalSource);
  check('同类资产变化拦截过期保存，生成期间原文变动拒收迟到草稿', () => {
    assert.equal(db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt, accepted);
  });
  promptPayloadOverride = { details: [{ dimension: 'identity', description: '无效引用内容', evidenceIds: ['peer_1'] }], designs: [], unresolved: [] };
  await assert.rejects(api.prepareAssetPromptDraft(versionId, false), /不存在的依据/);
  promptPayloadOverride = { details: [{ dimension: 'identity', description: '有记录的视觉细节', evidenceIds: ['description'] }], designs: [{ dimension: 'head', description: '未经授权的细节', reason: '模拟错误输出' }], unresolved: [] };
  await assert.rejects(api.prepareAssetPromptDraft(versionId, false), /未允许/);
  check('不接受无效来源或越权美术补全，原有提示词保持不变', () => {
    assert.equal(db.prepare('SELECT gen_prompt FROM asset_versions WHERE id=?').get(versionId).gen_prompt, accepted);
  });
  promptPayloadOverride = undefined;
  const llmProvider = config.providers.find(provider => provider.kind === 'llm');
  const setOutputLimit = maxTokens => api.saveProvider({ id: llmProvider.id, name: llmProvider.name, kind: 'llm', baseUrl: llmProvider.baseUrl, model: llmProvider.model, params: { maxTokens } });
  setOutputLimit(12288);
  await api.prepareAssetPromptDraft(versionId, false);
  const configuredPromptLimit = calls.filter(call => call.kind === 'llm').at(-1).body.max_tokens;
  await api.extractAssets('ep_demo_01');
  check('真实服务设置的最大输出优先于两个资产任务默认值', () => {
    assert.equal(configuredPromptLimit, 12288);
    assert.equal(calls.filter(call => call.kind === 'llm').at(-1).body.max_tokens, 12288);
  });
  const beforeTruncated = db.prepare('SELECT description,gen_prompt FROM asset_versions WHERE id=?').get(versionId);
  const assetCount = db.prepare('SELECT COUNT(*) n FROM assets').get().n;
  setOutputLimit(2048);
  llmResponseOverride = { choices: [{ message: { content: '{"assets":[]}' }, finish_reason: 'length' }] };
  await assert.rejects(api.prepareAssetPromptDraft(versionId, true), /2048 tokens/);
  await assert.rejects(api.extractAssets('ep_demo_01'), /资产抽取.*2048 tokens/);
  check('截断的资产抽取与细节草稿均拒收，错误显示真实额度且既有资产未变化', () => {
    assert.deepEqual(db.prepare('SELECT description,gen_prompt FROM asset_versions WHERE id=?').get(versionId), beforeTruncated);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM assets').get().n, assetCount);
  });
  llmResponseOverride = { choices: [{ message: { content: '{"assets":[{"name":"绝不能保存的半截道具"}' } }] };
  await assert.rejects(api.extractAssets('ep_demo_01'), /没写完/);
  llmResponseOverride = undefined;
  setOutputLimit(null);
  await api.extractAssets('ep_demo_01');
  const extractDefault = calls.filter(call => call.kind === 'llm').at(-1).body.max_tokens;
  await api.prepareAssetPromptDraft(versionId, false);
  check('未配置时采用更充足的默认额度，不把半截 JSON 写入数据库', () => {
    assert.equal(extractDefault, 16384);
    assert.equal(calls.filter(call => call.kind === 'llm').at(-1).body.max_tokens, 8192);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM assets').get().n, assetCount);
  });
  const segment = db.prepare(
    `SELECT s.id FROM segments s JOIN segment_sets st ON st.id = s.set_id
      WHERE s.episode_id = 'ep_demo_01' AND st.is_active = 1 LIMIT 1`,
  ).get();
  db.prepare('UPDATE segments SET missing_assets = ? WHERE id = ?').run(JSON.stringify(['狱警甲', '雨夜小巷', '林深']), segment.id);
  check('分镜缺失名单只报当前分镜点名且库里没有的资产', () => {
    assert.deepEqual(api.filterMissingAssets('ep_demo_01', api.flaggedMissingNames('ep_demo_01')), ['狱警甲', '雨夜小巷']);
  });
  const targeted = api.applyExtraction('ep_demo_01', { assets: [
    { type: 'character', name: '狱警甲', description: '穿深色制服、戴低檐帽的狱警，站在走廊尽头。' },
    { type: 'character', name: '宫女们', group: true, description: '穿统一青灰色宫装的数名宫女，发髻样式一致，站成两列。' },
    { type: 'scene', name: '雨夜小巷', description: '积水反光的狭窄小巷，两侧是斑驳的砖墙与铁皮门。' },
  ] }, 'asset-extract@qa', ['狱警甲', '宫女们', '不存在的道具']);
  check('定向抽取只落名单内资产，并回报名单里没抽到的名字', () => {
    const assets = api.listAssets(projectId);
    const names = assets.map(row => row.name);
    assert.ok(names.includes('狱警甲'));
    assert.ok(names.includes('宫女们'));
    assert.ok(!names.includes('雨夜小巷'));
    assert.equal(assets.find(row => row.name === '宫女们').isGroup, true);
    assert.equal(assets.find(row => row.name === '狱警甲').isGroup, false);
    assert.deepEqual(targeted.unmatched, ['不存在的道具']);
    assert.ok(targeted.skipped.some(item => item.name === '雨夜小巷' && item.reason.includes('定向')));
  });
  const groupPreview = await api.previewAssetImage(versionId, 'group');
  check('群像模式使用独立画幅、图片角色与提示词', () => {
    const group = groupPreview;
    assert.equal(group.aspectRatio, '16:9');
    assert.equal(group.imageRole, 'group');
    assert.match(group.prompt, /角色群像图/);
    assert.match(group.prompt, /多名角色/);
  });
  const tempId = api.createAsset({
    projectId,
    episodeId: 'ep_demo_01',
    type: 'prop',
    name: '临时道具',
    description: '一把用于覆盖测试的临时道具，木柄铁头，没有任何分镜引用。',
  });
  llmResponseOverride = { choices: [{ message: { content: JSON.stringify({ assets: [
    { type: 'character', name: '林深', description: '重新提取后的林深描述：黑发，深色长风衣，怀表链露出。' },
    { type: 'prop', name: '怀表', description: '重新提取后的怀表描述：黄铜表壳，表盘有裂纹。' },
    { type: 'character', name: '新角色', description: '穿灰蓝短打的新角色，腰间系深色腰带。' },
  ] }) } }] };
  const cover = await api.previewAssetExtraction('ep_demo_01', api.createAssetUsagePort());
  check('覆盖提取预览会对比现有资产并标出同名项', () => {
    const overwriteCall = calls.filter(call => call.kind === 'llm').at(-1);
    assert.match(overwriteCall.body.messages[1].content, /本次为覆盖式重新提取，不提供已有资产清单/);
    assert.ok(!overwriteCall.body.messages[1].content.includes('（还没有任何资产）'));
    assert.equal(cover.candidates.length, 3);
    assert.ok(cover.existing.some(item => item.assetId === tempId && !item.sameName));
    assert.equal(cover.existing.find(item => item.assetId === 'ast_lin_shen').sameName, true);
    assert.equal(cover.existing.find(item => item.assetId === 'ast_pocket_watch').sameName, true);
    assert.equal(cover.existing.find(item => item.assetId === 'ast_warehouse').sameName, false);
    assert.equal(cover.existing.find(item => item.assetId === 'ast_warehouse').referenced, true);
  });
  const covered = api.applyAssetExtraction(cover.token, ['ast_pocket_watch'], api.createAssetUsagePort());
  check('二次提取清空所有未保留资产，保留项合并', () => {
    const assets = api.listAssets(projectId);
    assert.equal(covered.created, 2, '林深与新角色写入');
    assert.equal(covered.removed, cover.existing.length - 1, '除保留的怀表外全部清空');
    assert.equal(covered.kept, 1, '只保留用户勾选的怀表');
    assert.ok(assets.some(item => item.id === 'ast_pocket_watch'), '保留的怀表仍在');
    assert.equal(api.getAssetDetail(tempId), null, '未保留的临时道具被删除');
    assert.equal(api.getAssetDetail('ast_lin_shen'), null, '未保留的林深整条被清空');
    assert.equal(api.getAssetDetail('ast_warehouse'), null, '未保留的旧仓库整条被清空');
    const lin = assets.find(item => item.name === '林深');
    assert.ok(lin && lin.description.includes('重新提取后的林深描述'), '同名新资产已写入');
    assert.ok(lin.id !== 'ast_lin_shen', '未保留的同名资产不是原地保留');
    assert.ok(assets.some(item => item.name === '新角色'), '新批次资产已写入');
    assert.ok(covered.skipped.some(item => item.name === '怀表' && item.reason.includes('保留')));
  });
  llmResponseOverride = undefined;
  llmResponseOverride = { choices: [{ message: { content: JSON.stringify({ assets: [
    { type: 'character', name: '林深', description: '完全不保留时的重新提取描述：黑发，深色长风衣。' },
  ] }) } }] };
  const wipePreview = await api.previewAssetExtraction('ep_demo_01', api.createAssetUsagePort());
  const beforeIds = api.listAssets(projectId).map(item => item.id);
  const wiped = api.applyAssetExtraction(wipePreview.token, [], api.createAssetUsagePort());
  check('一个都不保留时，现有资产全部清空，只写入新批次', () => {
    assert.equal(wiped.kept, 0);
    assert.equal(wiped.removed, beforeIds.length);
    const after = api.listAssets(projectId);
    assert.equal(after.length, 1);
    assert.equal(after[0].name, '林深');
    assert.ok(!beforeIds.includes(after[0].id), '同名资产也重新创建，不是原 ID');
  });
  llmResponseOverride = undefined;
  llmResponseOverride = { choices: [{ message: { content: JSON.stringify({ assets: [
    { type: 'prop', name: '小说来源道具', description: '小说原文里出现过的旧铜钥匙，齿口磨损，系着一截褪色红绳。' },
  ] }) } }] };
  await api.extractAssets('ep_demo_01', [], 'novel');
  llmResponseOverride = undefined;
  check('小说引擎提取的资产记录小说来源', () => {
    const novelRow = db.prepare("SELECT source_kind, source_script_hash FROM assets WHERE name='小说来源道具'").get();
    const novelHash = db.prepare("SELECT script_hash FROM episodes WHERE id='ep_demo_01'").get().script_hash;
    assert.equal(novelRow.source_kind, 'novel');
    assert.equal(novelRow.source_script_hash, novelHash);
  });
  const sceneAssetId = api.createAsset({
    projectId,
    episodeId: 'ep_demo_01',
    type: 'scene',
    name: '测试客栈',
    description: '木构客栈大堂，主入口在南侧，柜台与楼梯分列东西，方桌沿两侧排开。',
  });
  const sceneVersionId = api.getAssetDetail(sceneAssetId).versions[0].id;
  const fourViewPreview = await api.previewAssetImage(sceneVersionId, 'four-view');
  check('四视图预览：先展开四段机位，再拼版式、纯净底图与负面段', () => {
    assert.equal(fourViewPreview.mode, 'four-view');
    assert.equal(fourViewPreview.aspectRatio, '16:9');
    assert.equal(fourViewPreview.imageRole, 'scene');
    for (const phrase of ['左上角｜平视全景', '右上角｜俯视视角', '左下角｜反向平视', '右下角｜反向俯视', '2 条白色分隔线', '单张单幅', '纯净底图', '无人空场', '人物不入画面']) {
      assert.ok(fourViewPreview.prompt.includes(phrase), `四视图提示词缺少 ${phrase}`);
    }
    assert.ok(db.prepare('SELECT four_view_prompt FROM asset_versions WHERE id=?').get(sceneVersionId).four_view_prompt.includes('【空间结构】'));
  });
  failSubmit = false;
  const fourViewGenerated = await api.generateAssetImage(sceneVersionId, 'four-view', fourViewPreview.fingerprint);
  check('四视图只保存 2×2 整图，不做本地切分', () => {
    const sent = calls.filter(c => c.kind === 'image').at(-1).body;
    assert.equal(sent.imageSize, '2K');
    assert.equal(sent.aspectRatio, '16:9');
    const images = fourViewGenerated.images.filter(image => image.versionId === sceneVersionId);
    assert.deepEqual(images.map(image => image.viewLabel), ['board']);
    assert.equal(images[0].isPrimary, true);
    assert.equal(fourViewGenerated.images.filter(image => image.versionId === sceneVersionId && image.isPrimary).length, 1);
    assert.equal(db.prepare("SELECT status FROM jobs WHERE kind='image_gen' ORDER BY created_at DESC LIMIT 1").get().status, 'succeeded');
  });
  check('描述一改，四视图缓存清空，下次重新展开', () => {
    api.updateAssetVersion(sceneVersionId, { description: '木构客栈大堂，主入口在南侧。' });
    assert.equal(db.prepare('SELECT four_view_prompt FROM asset_versions WHERE id=?').get(sceneVersionId).four_view_prompt, null);
  });
  check('资产图片变更后发出信号，退订后不再收到', () => {
    const seen = [];
    const off = api.onAssetImagesChanged((assetId) => seen.push(assetId));
    api.updateAssetVersion(sceneVersionId, { label: '测试造型' });
    off();
    api.notifyAssetImagesChanged('ast_ignored');
    assert.deepEqual(seen, [sceneAssetId]);
  });
  console.log(`asset style and detailed prompt workflow: ${checks} checks passed`);
} finally {
  api?.closeDatabase();
  if (path.dirname(scratch) === tmpRoot && path.basename(scratch).startsWith('asset-style-test-')) rmSync(scratch, { recursive: true, force: true });
}
