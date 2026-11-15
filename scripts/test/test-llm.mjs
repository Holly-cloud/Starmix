// 实际 LLM 客户端的输出额度与截断处理；只使用内存模拟响应，不读取用户配置或密钥。
import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'llm-test-'));
let api;
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log('  ok   ' + name); };
const calls = [];
const envelope = (content = '{"ok":true}', reason = 'stop') => ({ choices: [{ message: { content }, finish_reason: reason }] });
let reply = () => new Response(JSON.stringify(envelope()), { headers: { 'content-type': 'application/json' } });
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'http://127.0.0.1:19997/v1/chat/completions', '测试禁止外部网络');
  calls.push(JSON.parse(options.body));
  return reply();
};
const request = { task: 'asset-prompt', system: '只输出 JSON', user: '资产视觉细节', defaultMaxTokens: 8192 };
const streamResponse = (content, reason = 'stop') => new Response([
  'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }),
  'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] }),
  'data: [DONE]',
].join('\n\n'), { headers: { 'content-type': 'text/event-stream' } });
try {
  const bundle = await rolldown({ input: '\0llm-test', platform: 'node',
    external: id => !id.startsWith('.') && !id.startsWith('\0') && !path.isAbsolute(id),
    plugins: [{ name: 'memory-provider',
      resolveId(id, importer) {
        if (id === '\0llm-test' || id === '\0providers') return id;
        if (id === './providers' && importer?.replaceAll('\\', '/').endsWith('/llm.ts')) return '\0providers';
      },
      load(id) {
        if (id === '\0llm-test') return 'export * from ' + JSON.stringify(path.join(root, 'src/platform/render/llm.ts')) + ';export * from ' + JSON.stringify(path.join(root, 'src/platform/render/llm-streams.ts')) + ';export {configureProvider} from "\\0providers";';
        if (id === '\0providers') return `let maxTokens=null;export function configureProvider(value){maxTokens=value};export function resolveLlm(){return {providerName:'模拟文字服务',providerId:'fake',baseUrl:'http://127.0.0.1:19997/v1',apiKey:'not-a-real-key',model:'fake',temperature:0.2,maxTokens,timeoutMs:3000}};export function resolveFrozenLlm(target){return {...target,apiKey:'not-a-real-key'}};export function sanitize(value){return value}`;
      },
    }], logLevel: 'silent',
  });
  await bundle.write({ file: path.join(scratch, 'backend.mjs'), format: 'esm' }); await bundle.close();
  api = await import(pathToFileURL(path.join(scratch, 'backend.mjs')));
  await check('未配置服务额度时使用任务默认值，正文可正常解析', async () => {
    assert.deepEqual(await api.chatJson(request), { ok: true });
    assert.equal(calls.at(-1).max_tokens, 8192);
  });
  await check('调高或调低服务最大输出都真实进入请求，不被资产默认值覆盖', async () => {
    for (const limit of [16384, 1024]) {
      api.configureProvider(limit); await api.chatJson(request);
      assert.equal(calls.at(-1).max_tokens, limit);
    }
  });
  await check('保留特殊任务的显式上限及其他任务未配置时的既有行为', async () => {
    await api.chatJson({ ...request, maxTokens: 6000 }); assert.equal(calls.at(-1).max_tokens, 6000);
    api.configureProvider(null);
    await api.chatJson({ task: 'shot-split', system: '', user: '' }); assert.equal(calls.at(-1).max_tokens, undefined);
  });
  await check('非流式 finish_reason=length 即使 JSON 可解析也拒收，且不会自动重发', async () => {
    reply = () => new Response(JSON.stringify(envelope('{"assets":[]}', 'length')));
    const before = calls.length;
    await assert.rejects(api.chatJson({ ...request, task: 'asset-extract', defaultMaxTokens: 16384 }), error => error instanceof api.LlmOutputTruncatedError && error.confirmed && /资产抽取/.test(error.message) && /16384 tokens/.test(error.message));
    assert.equal(calls.length, before + 1);
  });
  await check('推理占满额度而正文为空时给出截断原因', async () => {
    reply = () => new Response(JSON.stringify({ choices: [{ message: { content: null, reasoning_content: '模拟推理' }, finish_reason: 'length' }] }));
    await assert.rejects(api.chatJson(request), error => error.confirmed && /8192 tokens/.test(error.message));
  });
  await check('缺少结束标记时，根对象未闭合也不采纳局部资产列表', async () => {
    reply = () => new Response(JSON.stringify(envelope('{"assets":[{"name":"道具"}')));
    await assert.rejects(api.chatJson(request), error => error instanceof api.LlmOutputTruncatedError && !error.confirmed && /没写完/.test(error.message) && /8192 tokens/.test(error.message));
  });
  await check('有效围栏、说明及字符串中的括号和转义保持兼容', () => {
    const value = { name: '带引号"、反斜杠\\与括号 { [ } ] 的名称', list: [{ text: '完整' }] };
    assert.deepEqual(api.parseJsonLoose('说明：\n```json\n' + JSON.stringify(value) + '\n```\n以上为结果。'), value);
    assert.deepEqual(api.parseJsonLoose(JSON.stringify([value])), [value]);
    assert.throws(() => api.parseJsonLoose('{"list":[{"text":"半截"}'), api.LlmOutputTruncatedError);
  });
  await check('完整但语法错误的 JSON 与纯文本不误报长度截断', async () => {
    for (const content of ['{"ok":undefined}', '模型没有遵守格式']) {
      reply = () => new Response(JSON.stringify(envelope(content)));
      await assert.rejects(api.chatJson(request), error => !(error instanceof api.LlmOutputTruncatedError) && /不是 JSON/.test(error.message));
    }
  });
  await check('流式响应结束前的截断标记和未换行尾包都被识别', async () => {
    reply = () => streamResponse('{"ok":true}', 'length');
    await assert.rejects(api.chatJson(request, { onProgress() {} }), error => error.confirmed && /8192 tokens/.test(error.message));
  });
  await check('忽略 stream 参数的服务也不能漏掉截断标记', async () => {
    reply = () => new Response(JSON.stringify(envelope('{"ok":true}', 'max_tokens')));
    await assert.rejects(api.chatJson(request, { onProgress() {} }), error => error.confirmed && /截断/.test(error.message));
  });
  await check('正常流式与忽略 stream 的完整响应仍能交付并报告进度', async () => {
    const counts = [];let activity=0;
    reply = () => streamResponse('{"ok":true}');
    assert.deepEqual(await api.chatJson(request, { onProgress: n => counts.push(n),onActivity:()=>activity++ }), { ok: true });
    assert.ok(activity>=2);
    assert.ok(counts.at(-1) > 0);
    reply = () => new Response(JSON.stringify(envelope('```\n完整剧本\n```')));
    assert.equal(await api.chatText(request, { onProgress() {} }), '完整剧本');
  });
  await check('流式任务可被实时监控，增量、结束状态与全文都可查询', async () => {
    api.clearLlmStreams();
    const events = [];
    const off = api.onLlmStreamEvent(event => events.push(event));
    reply = () => streamResponse('{"ok":true}');
    await api.chatJson(request, { onProgress() {}, monitor: { label: '监控用例', detail: '第 1 集 · 测试' } });
    off();
    const session = api.listLlmStreams().find(item => item.label === '监控用例');
    assert.equal(session.status, 'succeeded');
    assert.equal(session.text, '{"ok":true}');
    assert.equal(session.detail, '第 1 集 · 测试');
    assert.equal(events[0].type, 'start');
    assert.equal(events.at(-1).type, 'end');
    assert.equal(events.map(event => event.append).join(''), '{"ok":true}');
    reply = () => new Response('{"error":"boom"}', { status: 500 });
    await assert.rejects(api.chatJson(request, { onProgress() {}, monitor: { label: '失败用例' } }));
    const failed = api.listLlmStreams().find(item => item.label === '失败用例');
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /500/);
  });
  await check('网关 504 的 HTML 只显示可执行的中文提示，不泄漏页面源码', async () => {
    reply = () => new Response('<!DOCTYPE html><html><head><title>504 Gateway Time-out</title></head><body><h1>504 Gateway Time-out</h1><script>secret()</script></body></html>', { status: 504, headers: { 'content-type': 'text/html' } });
    await assert.rejects(api.chatText({ ...request, task: 'script-adapt' }), error =>
      /HTTP 504/.test(error.message) && /网关超时/.test(error.message) && /原文和已有剧本稿未改动/.test(error.message) && !/<html|DOCTYPE|<script/i.test(error.message),
    );
  });
  await check('其他错误的 HTML 提取标题，保留状态码但不把源码塞进界面', async () => {
    reply = () => new Response('<html><head><title>Bad Request</title></head><body>invalid payload</body></html>', { status: 400 });
    await assert.rejects(api.chatJson(request), error =>
      /返回 400/.test(error.message) && /Bad Request/.test(error.message) && !/<html|<body/i.test(error.message),
    );
  });
  await check('已取消的请求不会发出网络调用', async () => {
    const before = calls.length;
    const controller = new AbortController(); controller.abort();
    await assert.rejects(api.chatJson(request, { signal: controller.signal }), api.LlmCancelledError);
    assert.equal(calls.length, before);
  });
  console.log(`LLM output budgets and truncation: ${checks} checks passed`);
} finally {
  globalThis.fetch = originalFetch;
  if (path.dirname(scratch) === tmpRoot && path.basename(scratch).startsWith('llm-test-')) rmSync(scratch, { recursive: true, force: true });
}
