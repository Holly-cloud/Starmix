// 路径漂移回归。
//
// 为什么要有：2026-11-10 把 scripts 分成 test/qa/tools 之后，package.json 里的命令都改了，
// 但 release.mjs 里 `run('node', ['scripts/pack.mjs'])` 这种**代码里的字符串路径**没人看，
// 一路到发版才炸。这类引用不会被 tsc 或任何单测覆盖，只能专门扫一遍。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let checks = 0;
const ok = (name, fn) => { fn(); checks += 1; console.log('  ok   ' + name); };

const read = (file) => readFileSync(path.join(root, file), 'utf8');

/** 从一段文本里挑出所有形如 scripts/xxx/yyy.mjs 的路径 */
function scriptPaths(text) {
  return [...text.matchAll(/scripts\/(?:[a-z0-9-]+\/)?[a-z0-9-]+\.mjs/g)].map((hit) => hit[0]);
}

ok('package.json 里引用的脚本都存在', () => {
  const pkg = JSON.parse(read('package.json'));
  const missing = [];
  for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
    for (const target of scriptPaths(command)) {
      if (!existsSync(path.join(root, target))) missing.push(`${name} → ${target}`);
    }
  }
  assert.deepEqual(missing, [], '这些命令指向了不存在的脚本');
});

ok('发版与打包脚本里调用的路径都存在（代码里的字符串，tsc 管不着）', () => {
  const files = readdirSync(path.join(root, 'scripts/tools')).filter((name) => name.endsWith('.mjs'));
  const missing = [];
  for (const file of files) {
    for (const target of scriptPaths(read(`scripts/tools/${file}`))) {
      if (!existsSync(path.join(root, target))) missing.push(`${file} → ${target}`);
    }
  }
  assert.deepEqual(missing, [], '脚本之间互相调用的路径失效');
});

ok('源码注释里让人照抄的命令也指向真实文件', () => {
  const dirs = ['src/platform', ...readdirSync(path.join(root, 'src/features')).map((d) => `src/features/${d}/main`)];
  const files = dirs.flatMap((d) => existsSync(path.join(root, d)) ? readdirSync(path.join(root, d)).filter((n) => n.endsWith('.mjs')).map((n) => `${d}/${n}`) : []);
  const missing = [];
  for (const file of files) {
    for (const target of scriptPaths(read(file))) {
      if (!existsSync(path.join(root, target))) missing.push(`${file} → ${target}`);
    }
  }
  assert.deepEqual(missing, [], '注释里的命令照抄会报「找不到模块」');
});

console.log(`路径回归：${checks} 项通过`);
