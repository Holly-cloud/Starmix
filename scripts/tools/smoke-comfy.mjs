// ComfyUI 视频后端冒烟测试：只验证「连得上 + 工作流能提交 + 能取回产物」。
//
// 真的跑一次渲染要好几分钟，不适合放进 npm test。
// 这里用宿主上已有的图片工作流（FireRed）跑一遍，验证协议链路通；
// 视频工作流的产物路径不一样，那部分靠人工确认。
//
// 用法：node --experimental-strip-types scripts/tools/smoke-comfy.mjs [工作流id]
// 需要环境变量 STARMIX_COMFY_SSH（默认 holly@172.20.128.1）

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

// 直接 import 编译产物（build 后的 out/main 里没有单独导出，这里走源码的 tsx）
const mod = await import('../../src/platform/comfy/videobackends-comfy.ts');
const tunnel = await import('../../src/platform/comfy/comfy-tunnel.ts');

const ssh = process.env.STARMIX_COMFY_SSH || 'holly@172.20.128.1';
const workflowId = process.argv[2] || 'image_firered_image_edit1_1';

const ctx = {
  providerId: 'smoke',
  providerName: '冒烟测试',
  baseUrl: '',
  apiKey: '',
  model: 'smoke',
  params: {
    temperature: null,
    maxTokens: null,
    timeoutMs: null,
    videoMaxSeconds: null,
    videoBackend: 'comfy',
    comfyWorkflowId: workflowId,
    comfySshHost: ssh,
  },
  signal: new AbortController().signal,
};

console.log('== 1. 测试连接 ==');
const testResult = await mod.comfyVideoBackend.test(ctx);
console.log(`   ${testResult.ok ? 'OK' : '失败'} · ${testResult.message}`);
if (testResult.detail) console.log(`   ${testResult.detail}`);
if (!testResult.ok) {
  console.log('\n连接失败，停止。');
  tunnel.stopTunnel();
  process.exit(1);
}

console.log('\n== 2. 提交工作流并取回产物 ==');
const started = Date.now();
try {
  const result = await mod.comfyVideoBackend.generate(
    ctx,
    {
      prompt: 'a red apple on a wooden table, studio photo, soft lighting',
      durationSeconds: 5,
      aspectRatio: '16:9',
      resolution: '1080P',
      referenceImages: [],
    },
    (p) => console.log(`   ${p.percent}% ${p.note ?? ''}`),
  );
  console.log(`\n== 3. 完成（${Math.round((Date.now() - started) / 1000)} 秒）==`);
  console.log(`   产物 ${result.buffer.length} 字节 · ${result.ext} · taskId=${result.taskId}`);
  if (result.buffer.length === 0) {
    console.log('   产物是空的');
    process.exit(1);
  }
} catch (error) {
  console.log(`\n生成失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
} finally {
  tunnel.stopTunnel();
}
