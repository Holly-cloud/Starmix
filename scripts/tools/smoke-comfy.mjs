// ComfyUI 视频后端冒烟测试：只验证「连得上 + 内置工作流能提交 + 能取回产物」。
//
// 真的跑一次渲染要好几分钟，不适合放进 npm test。
// 这套工作流是图生视频，必须给一张首帧图，所以第一个参数是图片路径。
//
// 用法：node scripts/tools/smoke-comfy.mjs [首帧图] [秒数]
//   默认图片 scripts/fixtures/mock-portrait.png，默认 5 秒
// 需要环境变量 STARMIX_COMFY_SSH（默认 holly@172.20.128.1）

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

// 直接 import 源码（node 22 自带 strip-types）
const mod = await import('../../src/platform/comfy/videobackends-comfy.ts');
const tunnel = await import('../../src/platform/comfy/comfy-tunnel.ts');

const ssh = process.env.STARMIX_COMFY_SSH || 'holly@172.20.128.1';
const firstFrame = process.argv[2] || path.join(root, 'scripts', 'fixtures', 'mock-portrait.png');
const seconds = Number(process.argv[3] ?? 5) || 5;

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

console.log(`\n== 2. 提交工作流并取回产物（首帧 ${firstFrame}，${seconds} 秒）==`);
const started = Date.now();
try {
  const result = await mod.comfyVideoBackend.generate(
    ctx,
    {
      prompt: '镜头缓缓推近，光线从左侧扫过，画面保持安静',
      durationSeconds: seconds,
      aspectRatio: '16:9',
      resolution: '1080P',
      referenceImages: [firstFrame],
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
