// 构建 AI Canvas 前端产物到 resources/canvas。
//
// 上游固定提交见 vendor/ai-canvas/PINNED.md。这里只负责：
// 缺依赖时安装，然后调用上游的 build:starmix。
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const vendor = path.join(root, 'vendor', 'ai-canvas');
const outDir = path.join(root, 'resources', 'canvas');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(args) {
  const result = spawnSync(npm, args, {
    cwd: vendor,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

// npm 装完会在 node_modules 里写 .package-lock.json；只看目录在不在，会把中断的安装
// 当成功，随后 tsc 落到根仓库的 5.9 上，报一堆与画布无关的类型错误。
if (!existsSync(path.join(vendor, 'node_modules', '.package-lock.json'))) {
  run(['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
}

run(['run', 'build:starmix']);

const entry = path.join(outDir, 'index.html');
if (!existsSync(entry)) {
  console.error(`画布构建完成，但找不到 ${entry}`);
  process.exit(1);
}

const bytes = statSync(entry).size;
console.log(`画布产物：${path.relative(root, outDir)}（index.html ${bytes} 字节）`);
