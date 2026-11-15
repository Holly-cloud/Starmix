// 本机 HTTP 的真实协议回归；隔离配置，禁止外部请求，不启动真实 SSH / GPU。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const modPath = (name) => {
  if (name.startsWith('split/')) return path.join(root, 'src/features/split/main', name.slice(6) + '.ts');
  if (name === 'render/videogen') return path.join(root, 'src/features/canvas/main/videogen.ts');
  if (name === 'project/screenplay') return path.join(root, 'src/features/script/main/screenplay.ts');
  const [head, ...rest] = name.split('/');
  const bases = { core: 'src/platform/core', config: 'src/platform/config', updater: 'src/platform/updater', backend: 'src/platform/comfy', qa: 'src/platform/qa', render: 'src/platform/render', asset: 'src/features/asset/main', shot: 'src/features/canvas/main', project: 'src/features/project/main' };
  return path.join(root, bases[head], rest.join('/') + '.ts');
};

mkdirSync(path.join(root, '.tmp'), { recursive: true });
const scratch = mkdtempSync(path.join(root, '.tmp', 'comfy-test-'));
process.env.STARMIX_CONFIG_DIR = path.join(scratch, 'config');
process.env.STARMIX_DB = path.join(scratch, 'test.db');
process.env.STARMIX_MEDIA_DIR = path.join(scratch, 'media');
const entry = '\0comfy-test';
const bundle = await rolldown({ input: entry, platform: 'node', logLevel: 'silent',
  external: id => id !== 'electron' && !id.startsWith('.') && !id.startsWith('\0') && !path.isAbsolute(id),
  plugins: [{ name: 'isolated-comfy-runtime',
    resolveId(id) {
      if (id === entry) return id;
      if (id === 'electron') return '\0electron-stub';
      if (id === './comfy-tunnel') return '\0tunnel-stub';
    },
    load(id) {
      if (id === '\0electron-stub') return `export const app={isPackaged:false,getAppPath:()=>${JSON.stringify(root)},getPath:()=>${JSON.stringify(scratch)}};export const dialog={};export class BrowserWindow {}`;
      if (id === '\0tunnel-stub') return 'export const COMFY_REMOTE_PORT=8188;export const tunnelCalls=[];export async function ensureTunnel(...args){tunnelCalls.push(args);return "http://127.0.0.1:18188"}';
      if (id === entry) return [
        ...['config/config', 'backend/comfy-base', 'backend/comfy-manager', 'backend/comfy-workflows', 'backend/videobackends-comfy', 'backend/fake-comfy'].map(name => `export * from ${JSON.stringify(modPath(name))};`),
        `export * from ${JSON.stringify(path.join(root, 'src/platform/comfy/comfy-connection.ts'))};`,
        'export {tunnelCalls} from "./comfy-tunnel";',
      ].join('\n');
    },
  }],
});
await bundle.write({ file: path.join(scratch, 'backend.mjs'), format: 'esm' });
await bundle.close();
const api = await import(pathToFileURL(path.join(scratch, 'backend.mjs')));
let count = 0;
async function check(name, fn) { await fn(); count++; console.log('  ok   ' + name); }
const servers = [];
const nativeFetch = globalThis.fetch;
const requests = [];
const origins = new Set();
globalThis.fetch = async (input, options) => {
  const url = new URL(String(input));
  assert.ok(origins.has(url.origin), '禁止测试访问其他服务：' + url.origin);
  requests.push(url.href);
  return nativeFetch(input, options);
};
try {
  for (const [input, expected] of [
    [' http://127.0.0.1:8188/ ', 'http://127.0.0.1:8188'],
    ['http://localhost:8188///', 'http://localhost:8188'],
    ['http://192.168.1.9:8188/', 'http://192.168.1.9:8188'],
    ['https://comfy.example/proxy/comfy/', 'https://comfy.example/proxy/comfy'],
    ['user@host', 'user@host'], ['user@host:2222', 'user@host:2222'],
  ]) await check('地址兼容：' + input.trim(), () => assert.equal(api.normalizeComfyConnection(input), expected));
  for (const input of ['', '127.0.0.1:8188', 'http://', 'http://user:pass@localhost:8188', 'http://localhost:8188/?token=a', 'http://localhost:8188/#page', 'http://local host:8188', 'user@host:0', 'user@host:65536']) {
    await check('拒绝无效地址：' + input, () => assert.throws(() => api.normalizeComfyConnection(input), /ComfyUI 地址/));
  }
  await check('旧配置自动识别连接方式', () => {
    assert.equal(api.comfyConnectionMode(null), 'http');
    assert.equal(api.comfyConnectionMode('http://127.0.0.1:8188/'), 'http');
    assert.equal(api.comfyConnectionMode('user@host:2222'), 'ssh');
  });
  const fake = await api.startFakeComfy({ payload: Buffer.from('local-comfy-video-fixture'), historyDelayMs: 30, writeEmptyFirst: false });
  const second = await api.startFakeComfy();
  servers.push(fake, second); origins.add(fake.base); origins.add(second.base);
  const providerInput = (name, target) => ({ kind: 'video', name, baseUrl: '', model: '', params: { videoBackend: 'comfy', comfySshHost: target } });
  let providerId, secondId;
  await check('HTTP 服务无 API Key、模型名、通用接口地址也能保存并重读', () => {
    const view = api.saveProvider(providerInput('本机 ComfyUI', fake.base + '/'));
    const provider = view.providers.find(item => item.name === '本机 ComfyUI'); providerId = provider.id;
    assert.equal(provider.params.comfySshHost, fake.base); assert.equal(provider.hasKey, false);
    assert.equal(api.loadConfig().providers.find(item => item.id === providerId).params.comfySshHost, fake.base);
    assert.ok(api.configPath().startsWith(scratch));
  });
  const ctx = target => ({ providerId, providerName: 'ComfyUI QA', baseUrl: '', model: 'comfyui', apiKey: '',
    params: { ...api.loadConfig().providers.find(item => item.id === providerId).params, comfySshHost: target }, signal: new AbortController().signal });
  await check('HTTP 直连测试命中真实本机 /system_stats', async () => {
    const result = await api.comfyVideoBackend.test(ctx(fake.base + '/'));
    assert.equal(result.ok, true); assert.match(result.message, /0.0.0-fake/);
  });
  const bad = createServer((req, res) => {
    res.writeHead(req.url.startsWith('/error/') ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.startsWith('/error/') ? { system: {}, devices: [] } : { hello: 'not comfy' }));
  });
  await new Promise(resolve => bad.listen(0, '127.0.0.1', resolve));
  const badBase = 'http://127.0.0.1:' + bad.address().port; origins.add(badBase);
  servers.push({ stop: () => new Promise(resolve => { bad.closeAllConnections(); bad.close(resolve); }) });
  await check('HTTP 错误不能误报已连接', async () => {
    const result = await api.comfyVideoBackend.test(ctx(badBase + '/error'));
    assert.equal(result.ok, false); assert.match(result.detail, /HTTP 503/);
  });
  await check('普通 JSON 服务不能误报为 ComfyUI', async () => {
    const result = await api.comfyVideoBackend.test(ctx(badBase));
    assert.equal(result.ok, false); assert.match(result.detail, /不是 ComfyUI/);
  });
  const apiFile = path.join(scratch, '已下载_API.json');
  writeFileSync(apiFile, JSON.stringify({ prompt: {
    '1': { class_type: 'CLIPTextEncode', inputs: { text: 'original prompt' }, _meta: { title: 'Positive prompt' } },
    '2': { class_type: 'SaveVideo', inputs: { filename_prefix: 'video' } },
  } }));
  const uiFile = path.join(scratch, '已下载_UI.json');
  writeFileSync(uiFile, JSON.stringify({ nodes: [
    { id: 1, type: 'CLIPTextEncode', inputs: [{ name: 'text', widget: { name: 'text' } }], widgets_values: ['UI original'] },
    { id: 2, type: 'SaveVideo', inputs: [{ name: 'filename_prefix', widget: { name: 'filename_prefix' } }], widgets_values: ['video'] },
  ], links: [] }));
  await check('未保存的 HTTP 地址可直接导入下载的 API workflow', async () => {
    const result = await api.importComfyWorkflowFile({ filePath: apiFile, id: 'local_api', sshHost: fake.base + '/' });
    assert.equal(result.kind, 'video'); assert.equal(result.nodeCount, 2);
    assert.equal(api.loadComfyWorkflow('local_api')['1'].inputs.text, 'original prompt');
  });
  await check('普通 UI workflow 从所填 HTTP 地址读取节点定义并转换', async () => {
    const result = await api.importComfyWorkflowFile({ filePath: uiFile, id: 'local_ui', sshHost: fake.base });
    assert.equal(result.kind, 'video'); assert.equal(api.loadComfyWorkflow('local_ui')['1'].inputs.text, 'UI original');
  });
  await check('普通 UI workflow 无节点定义时给出可行动的错误', async () => {
    // 404 object_info 由本机临时服务模拟。
    const before = requests.length;
    await assert.rejects(api.importComfyWorkflowFile({ filePath: uiFile, id: 'bad_ui', sshHost: fake.base + '/missing' }), /节点定义/);
    assert.ok(requests.slice(before).some(url => url.endsWith('/missing/object_info')));
  });
  const secondView = api.saveProvider(providerInput('第二个 ComfyUI', second.base));
  secondId = secondView.providers.find(item => item.name === '第二个 ComfyUI').id;
  api.setVideoProvider(secondId);
  await check('默认导入优先使用当前视频服务而非第一个服务', async () => {
    const before = requests.length;
    await api.importComfyWorkflowFile({ filePath: uiFile, id: 'active_provider' });
    assert.equal(requests[before], second.base + '/object_info');
  });
  await check('工作流页明确选择的服务覆盖当前服务', async () => {
    const before = requests.length;
    await api.importComfyWorkflowFile({ filePath: uiFile, id: 'chosen_provider', providerId });
    assert.equal(requests[before], fake.base + '/object_info');
  });
  await check('删除或无效的服务选择不能静默回退到别的机器', async () => {
    await assert.rejects(api.importComfyWorkflowFile({ filePath: uiFile, id: 'invalid_provider', providerId: 'missing' }), /服务不存在/);
  });
  await check('HTTP 生成走提交、WebSocket 完成、历史与下载的真实协议', async () => {
    const context = ctx(fake.base); context.params.comfyWorkflowId = 'local_api';
    const progress = [];
    const result = await api.comfyVideoBackend.generate(context, { prompt: 'local HTTP video prompt', durationSeconds: 5, aspectRatio: '16:9', resolution: '1080P', referenceImages: [] }, item => progress.push(item));
    assert.equal(result.buffer.toString(), 'local-comfy-video-fixture');
    assert.equal(result.ext, '.mp4'); assert.equal(result.taskId, 'fake-prompt-1');
    assert.equal(fake.state.submitted.prompt['1'].inputs.text, 'local HTTP video prompt');
    assert.ok(fake.state.historyQueries > 0); assert.ok(progress.some(item => item.note === '提交工作流'));
    assert.equal(result.workflow.id, 'local_api');
  });
  await check('HTTP 导入、连接和生成全程没有启动 SSH', () => assert.equal(api.tunnelCalls.length, 0));
  // 视频位是 LoadVideo → GetVideoComponents 两跳，音频位是 LoadAudio；
  // 本段没有这类素材时，整条链都要摘掉，不能留下没有输入的拆解节点。
  const mediaFile = path.join(scratch, '三类素材位.json');
  writeFileSync(mediaFile, JSON.stringify({ prompt: {
    '30': { class_type: 'LoadImage', inputs: { image: '' }, _meta: { title: '参考图 1' } },
    '31': { class_type: 'LoadImage', inputs: { image: '' }, _meta: { title: '参考图 2' } },
    '32': { class_type: 'LoadVideo', inputs: { file: '' }, _meta: { title: '参考视频 1' } },
    '33': { class_type: 'GetVideoComponents', inputs: { video: ['32', 0] }, _meta: { title: '参考视频 1 拆帧' } },
    '34': { class_type: 'LoadAudio', inputs: { audio: '' }, _meta: { title: '参考音频 1' } },
    '35': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: {
      'ref_images.ref_image_0': ['30', 0],
      'ref_images.ref_image_1': ['31', 0],
      'ref_videos.ref_video_0': ['33', 0],
      'ref_video_audios.ref_video_audio_0': ['33', 1],
      'ref_audios.ref_audio_0': ['34', 0],
    } },
    '36': { class_type: 'SaveVideo', inputs: { filename_prefix: 'video' } },
  } }));
  await check('视频与音频位没素材时整条链摘掉，孤岛节点一并剪掉', async () => {
    await api.importComfyWorkflowFile({ filePath: mediaFile, id: 'three_kinds', sshHost: fake.base });
    const context = ctx(fake.base); context.params.comfyWorkflowId = 'three_kinds';
    const portrait = path.join(root, 'scripts', 'fixtures', 'mock-portrait.png');
    const progress = [];
    await api.comfyVideoBackend.generate(context, { prompt: '三类素材位', durationSeconds: 5, aspectRatio: '16:9', resolution: '1080P', referenceImages: [portrait] }, item => progress.push(item));
    const submitted = fake.state.submitted.prompt;
    assert.equal(submitted['32'], undefined, '视频加载节点要剪掉');
    assert.equal(submitted['33'], undefined, '视频拆帧节点要剪掉，不然它没有输入');
    assert.equal(submitted['34'], undefined, '音频加载节点要剪掉');
    assert.equal(submitted['35'].inputs['ref_videos.ref_video_0'], undefined);
    assert.equal(submitted['35'].inputs['ref_video_audios.ref_video_audio_0'], undefined);
    assert.equal(submitted['35'].inputs['ref_audios.ref_audio_0'], undefined);
    assert.equal(submitted['31'], undefined, '空着的第二个图片位也要摘');
    assert.ok(String(submitted['30'].inputs.image).endsWith('mock-portrait.png'));
    assert.ok(progress.some(item => /音频位/.test(item.note ?? '')), '跳过的位置要按种类说清楚');
  });
  await check('工作流详情报出素材位与上限', async () => {
    const detail = await api.comfyWorkflowDetail('three_kinds');
    assert.deepEqual(detail.materials, [
      { kind: 'image', declared: 2, usable: 2, limit: 9 },
      { kind: 'video', declared: 1, usable: 1, limit: 3 },
      { kind: 'audio', declared: 1, usable: 1, limit: 3 },
    ]);
  });
  // 工作流留了两个图片位，本段只给一张：多出来的位置不能带着作者的原始文件名提交，
  // 否则 ComfyUI 会整份拒绝（400 prompt_outputs_failed_validation）。
  const refFile = path.join(scratch, '两位参考图.json');
  writeFileSync(refFile, JSON.stringify({ prompt: {
    '20': { class_type: 'LoadImage', inputs: { image: 'author_slot_a.png' }, _meta: { title: '人物参考' } },
    '21': { class_type: 'LoadImage', inputs: { image: 'author_slot_b.png' }, _meta: { title: '场景参考' } },
    '22': { class_type: 'MiniMaxH3ReferenceToVideo', inputs: { 'ref_images.ref_image_0': ['20', 0], 'ref_images.ref_image_1': ['21', 0] } },
    '23': { class_type: 'SaveVideo', inputs: { filename_prefix: 'video' } },
  } }));
  await check('多出的参考图位置不会带着作者的文件名提交', async () => {
    await api.importComfyWorkflowFile({ filePath: refFile, id: 'two_refs', sshHost: fake.base });
    const context = ctx(fake.base); context.params.comfyWorkflowId = 'two_refs';
    const portrait = path.join(root, 'scripts', 'fixtures', 'mock-portrait.png');
    const progress = [];
    await api.comfyVideoBackend.generate(context, { prompt: '只有一个参考图', durationSeconds: 5, aspectRatio: '16:9', resolution: '1080P', referenceImages: [portrait] }, item => progress.push(item));
    const submitted = fake.state.submitted.prompt;
    const payload = JSON.stringify(submitted);
    assert.ok(!payload.includes('author_slot_b.png'), '缺失的图片位必须被摘掉，不能原样提交');
    assert.ok(!payload.includes('author_slot_a.png'), '给了图的槽位要被真实文件名替换');
    assert.equal(submitted['21'], undefined, '没给图的位置节点整个移除');
    assert.equal(submitted['22'].inputs['ref_images.ref_image_1'], undefined, '指向被移除节点的连线也要断掉');
    assert.ok(String(submitted['20'].inputs.image).endsWith('mock-portrait.png'));
    assert.ok(progress.some(item => /已跳过/.test(item.note ?? '')), '要在进度里说明跳过了几个位置');
  });
  await check('已有 SSH 服务保留保存与解析行为', async () => {
    const view = api.saveProvider(providerInput('旧 SSH 服务', 'user@host:2222'));
    assert.equal(view.providers.find(item => item.name === '旧 SSH 服务').params.comfySshHost, 'user@host:2222');
    assert.equal(await api.resolveComfyBase('user@host:2222'), 'http://127.0.0.1:18188');
    assert.deepEqual(api.tunnelCalls, [['user@host:2222', 8188]]);
  });
  assert.equal(readFileSync(apiFile, 'utf8').includes('original prompt'), true, '源工作流未被修改');
  console.log(`\nComfyUI：${count} 项通过，隔离产物：${scratch}`);
} finally {
  globalThis.fetch = nativeFetch;
  await Promise.all(servers.map(server => server.stop()));
}
