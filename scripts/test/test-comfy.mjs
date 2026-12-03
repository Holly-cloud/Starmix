// 本机 HTTP 的真实协议回归；隔离配置，禁止外部请求，不启动真实 SSH / GPU。
//
// 重点验两件事：
//   1. 连得上、提交得出去、产物取得回来（真协议，假服务）；
//   2. 内置工作流只有六处会被改，其余一律照文件原样提交。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const modPath = (name) => {
  const [head, ...rest] = name.split('/');
  const bases = { core: 'src/platform/core', config: 'src/platform/config', updater: 'src/platform/updater', backend: 'src/platform/comfy', qa: 'src/qa', render: 'src/platform/render', project: 'src/features/project/main' };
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
      if (id === '\0electron-stub') return `export const app={isPackaged:false,getAppPath:()=>${JSON.stringify(root)},getPath:()=>${JSON.stringify(scratch)}};export const dialog={};export const nativeTheme={themeSource:'system',shouldUseDarkColors:false};export class BrowserWindow {}`;
      if (id === '\0tunnel-stub') return 'export const COMFY_REMOTE_PORT=8188;export const tunnelCalls=[];export async function ensureTunnel(...args){tunnelCalls.push(args);return "http://127.0.0.1:18188"}';
      if (id === entry) return [
        ...['config/config', 'backend/comfy-base', 'backend/h3-i2v', 'backend/videobackends-comfy', 'backend/fake-comfy'].map(name => `export * from ${JSON.stringify(modPath(name))};`),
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
const origins = new Set();
globalThis.fetch = async (input, options) => {
  const url = new URL(String(input));
  assert.ok(origins.has(url.origin), '禁止测试访问其他服务：' + url.origin);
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
  servers.push(fake); origins.add(fake.base);

  const providerInput = (name, target) => ({ kind: 'video', name, baseUrl: '', model: '', params: { videoBackend: 'comfy', comfySshHost: target } });
  let providerId;
  await check('HTTP 服务无 API Key、模型名、通用接口地址也能保存并重读', () => {
    const view = api.saveProvider(providerInput('本机 ComfyUI', fake.base + '/'));
    const provider = view.providers.find(item => item.name === '本机 ComfyUI'); providerId = provider.id;
    assert.equal(provider.params.comfySshHost, fake.base); assert.equal(provider.hasKey, false);
    assert.equal(api.loadConfig().providers.find(item => item.id === providerId).params.comfySshHost, fake.base);
    assert.ok(api.configPath().startsWith(scratch));
  });
  const ctx = target => ({ providerId, providerName: 'ComfyUI QA', baseUrl: '', model: 'comfyui', apiKey: '',
    params: { ...api.loadConfig().providers.find(item => item.id === providerId).params, comfySshHost: target }, signal: new AbortController().signal });

  // ── 工作流文件本身 ──
  const stored = api.loadH3Workflow();
  const targets = api.resolveH3Targets(stored);
  await check('内置工作流只留真正会执行的节点', () => {
    const classes = Object.values(stored).map(node => node.class_type);
    assert.ok(!classes.includes('MarkdownNote'), '注释节点要被剪掉');
    assert.ok(!classes.includes('ImageScaleToTotalPixels') && !classes.includes('GetImageSize'), '断开的尺寸预览要被剪掉');
    assert.equal(Object.keys(stored).length, 24);
  });
  await check('六个落点都能认出来', () => {
    assert.equal(stored[targets.duration.nodeId].inputs.value, 5);
    assert.equal(stored[targets.aspect.nodeId].inputs.aspect_ratio, '1:1 (Square)');
    assert.equal(stored[targets.turboMode.nodeId].inputs.value, false);
    assert.equal(stored[targets.turboSteps.nodeId].inputs.value, 8);
    assert.equal(stored[targets.turboStepsOff.nodeId].inputs.value, 20);
    assert.equal(stored[targets.image.nodeId].class_type, 'LoadImage');
    assert.equal(stored[targets.prompt.nodeId].class_type, 'MiniMaxH3ImageToVideo');
  });
  await check('LoadImage 不带前端专用 widget', () => assert.equal('upload' in stored[targets.image.nodeId].inputs, false));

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

  const portrait = path.join(root, 'scripts', 'fixtures', 'mock-portrait.png');
  await check('没有首帧图时直接拦下', async () => {
    assert.match(api.comfyVideoBackend.check({ prompt: 'x', durationSeconds: 5, aspectRatio: '16:9', resolution: '1080P', referenceImages: [] }), /首帧图/);
    const before = fake.state.submitted;
    await assert.rejects(
      api.comfyVideoBackend.generate(ctx(fake.base), { prompt: '没有首帧图', durationSeconds: 5, aspectRatio: '16:9', resolution: '1080P', referenceImages: [] }, () => {}),
      /首帧图/,
    );
    assert.equal(fake.state.submitted, before, '缺图时不该提交任何任务');
  });

  await check('HTTP 生成走提交、WebSocket 完成、历史与下载的真实协议', async () => {
    const progress = [];
    const result = await api.comfyVideoBackend.generate(
      ctx(fake.base),
      { prompt: 'local HTTP video prompt', durationSeconds: 6, aspectRatio: '16:9', resolution: '1080P', referenceImages: [portrait] },
      item => progress.push(item),
    );
    assert.equal(result.buffer.toString(), 'local-comfy-video-fixture');
    assert.equal(result.ext, '.mp4'); assert.equal(result.taskId, 'fake-prompt-1');
    assert.ok(fake.state.historyQueries > 0); assert.ok(progress.some(item => item.note === '提交工作流'));
    assert.equal(result.workflow.id, api.H3_WORKFLOW_ID);
    assert.equal(result.workflow.name, api.H3_WORKFLOW_NAME);
  });

  const submitted = () => fake.state.submitted.prompt;
  await check('六处写入生效：提示词、时长、首帧图、画幅、加速开关、加速步数', () => {
    const prompt = submitted();
    assert.equal(prompt[targets.prompt.nodeId].inputs.prompt, 'local HTTP video prompt');
    assert.equal(prompt[targets.duration.nodeId].inputs.value, 6);
    assert.ok(String(prompt[targets.image.nodeId].inputs.image).endsWith('mock-portrait.png'));
    assert.equal(prompt[targets.aspect.nodeId].inputs.aspect_ratio, '16:9 (Widescreen)');
    assert.equal(prompt[targets.turboMode.nodeId].inputs.value, false);
    assert.equal(prompt[targets.turboSteps.nodeId].inputs.value, 8);
  });
  await check('宽高与帧数仍是连线，不是被压平成字面量', () => {
    const i2v = submitted()[targets.prompt.nodeId].inputs;
    for (const field of ['width', 'height', 'length']) {
      assert.ok(Array.isArray(i2v[field]) && i2v[field].length === 2, field + ' 应该是连线');
    }
  });
  await check('其余参数照文件原样提交', () => {
    const prompt = submitted();
    const pickAll = (type) => Object.entries(stored).filter(([, node]) => node.class_type === type);
    for (const [id, node] of pickAll('UNETLoader')) assert.equal(prompt[id].inputs.unet_name, node.inputs.unet_name);
    for (const [id, node] of pickAll('CLIPLoader')) assert.equal(prompt[id].inputs.clip_name, node.inputs.clip_name);
    for (const [id, node] of pickAll('VAELoader')) assert.equal(prompt[id].inputs.vae_name, node.inputs.vae_name);
    assert.equal(prompt[targets.aspect.nodeId].inputs.megapixels, 0.4);
    assert.equal(prompt[targets.aspect.nodeId].inputs.multiple, 32);
    assert.equal(prompt[targets.turboStepsOff.nodeId].inputs.value, 20);
    assert.equal(prompt[targets.duration.nodeId].inputs.value, 6);
  });

  await check('加速打开后写进工作流，另一路步数不受影响', async () => {
    api.saveComfySettings({ turboMode: true, turboSteps: 12 });
    assert.equal(api.loadConfig().comfy.turboMode, true);
    await api.comfyVideoBackend.generate(
      ctx(fake.base),
      { prompt: '加速这一次', durationSeconds: 5, aspectRatio: '9:16', resolution: '1080P', referenceImages: [portrait] },
      () => {},
    );
    const prompt = submitted();
    assert.equal(prompt[targets.turboMode.nodeId].inputs.value, true);
    assert.equal(prompt[targets.turboSteps.nodeId].inputs.value, 12);
    assert.equal(prompt[targets.turboStepsOff.nodeId].inputs.value, 20);
    assert.equal(prompt[targets.aspect.nodeId].inputs.aspect_ratio, '9:16 (Portrait)');
  });
  await check('加速步数越界被夹到 1–80', () => {
    api.saveComfySettings({ turboMode: true, turboSteps: 999 });
    assert.equal(api.loadConfig().comfy.turboSteps, 80);
    api.saveComfySettings({ turboMode: false, turboSteps: -5 });
    assert.equal(api.loadConfig().comfy.turboSteps, 1);
    assert.equal(api.loadConfig().comfy.turboMode, false);
  });

  await check('HTTP 生成全程没有启动 SSH', () => assert.equal(api.tunnelCalls.length, 0));
  await check('已有 SSH 服务保留保存与解析行为', async () => {
    const view = api.saveProvider(providerInput('旧 SSH 服务', 'user@host:2222'));
    assert.equal(view.providers.find(item => item.name === '旧 SSH 服务').params.comfySshHost, 'user@host:2222');
    assert.equal(await api.resolveComfyBase('user@host:2222'), 'http://127.0.0.1:18188');
    assert.deepEqual(api.tunnelCalls, [['user@host:2222', 8188]]);
  });
  console.log(`\nComfyUI：${count} 项通过，隔离产物：${scratch}`);
} finally {
  globalThis.fetch = nativeFetch;
  await Promise.all(servers.map(server => server.stop()));
}
