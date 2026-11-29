// 结构回归：目录清单与磁盘互相核对。
//
// 为什么要有：README 的目录表曾经漏掉 creation-canvas、src/main、scripts/fixtures，
// 这类漂移 tsc 与功能测试都看不见，只能专门扫一遍（同类问题见 test-paths.mjs）。
// 名单的唯一事实源是 docs/architecture/README.md 的 structure 区块，测试只解析、不另存一份。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const docPath = 'docs/architecture/README.md';
let checks = 0;
const ok = (name, fn) => { fn(); checks += 1; console.log('  ok   ' + name); };

const read = (file) => readFileSync(path.join(root, file), 'utf8');
const abs = (p) => path.join(root, p.replace(/\/$/, ''));
const isDir = (p) => existsSync(abs(p)) && statSync(abs(p)).isDirectory();
const listDirs = (p) => readdirSync(abs(p), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `${p.replace(/\/$/, '')}/${entry.name}/`);

/** 清单区块第一列登记的目录（路径带尾部斜杠） */
function documented() {
  const text = read(docPath);
  const begin = text.indexOf('<!-- structure:begin -->');
  const end = text.indexOf('<!-- structure:end -->');
  assert.ok(begin >= 0 && end > begin, `${docPath} 缺少 structure:begin / structure:end 区块`);
  return [...text.slice(begin, end).matchAll(/^\|\s*`([^`]+)`/gm)].map((hit) => hit[1]);
}

// 已知债：这三个域还没有 index.ts 门面。补上后从这里删掉。
const FACADE_EXCEPTIONS = new Set([
  'src/features/project/',
  'src/features/script/',
  'src/features/canvas/',
]);

// 已知债：建了但没填的空目录。清掉后从这里删掉。
const KNOWN_EMPTY = new Set([
  'src/features/asset/main',
  'src/features/asset/extract/test',
  'src/features/creation-canvas/renderer/inspector',
]);

function walkEmpty(dir) {
  const found = [];
  for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = `${dir.replace(/\/$/, '')}/${entry.name}`;
    if (readdirSync(abs(child)).length === 0) found.push(child);
    else found.push(...walkEmpty(child));
  }
  return found;
}

ok('清单里登记的目录都存在', () => {
  const missing = documented().filter((dir) => !isDir(dir));
  assert.deepEqual(missing, [], '这些目录登记了但磁盘上没有，删掉这一行或补回目录');
});

ok('features / platform 下的模块都登记了', () => {
  const listed = new Set(documented());
  const undeclared = ['src/features', 'src/platform']
    .flatMap((parent) => listDirs(parent))
    .filter((dir) => !listed.has(dir));
  assert.deepEqual(undeclared, [], '新增了模块但没进 docs/architecture/README.md 的清单');
});

ok('每个域都有 index.ts 门面（例外清单除外）', () => {
  const missing = listDirs('src/features')
    .filter((dir) => !FACADE_EXCEPTIONS.has(dir))
    .filter((dir) => !existsSync(abs(`${dir}index.ts`)));
  assert.deepEqual(missing, [], '域缺 index.ts，域外只能直接 import 它的 main/');
});

ok('src 下没有未登记的空目录', () => {
  const empty = walkEmpty('src');
  const unexpected = empty.filter((dir) => !KNOWN_EMPTY.has(dir));
  const stale = [...KNOWN_EMPTY].filter((dir) => !empty.includes(dir));
  assert.deepEqual(unexpected, [], '出现空目录：填内容、删掉，或写进 KNOWN_EMPTY 并记入已知债务');
  assert.deepEqual(stale, [], 'KNOWN_EMPTY 里的目录已经不空或已删除，清掉这条例外');
});

ok('每个技能目录都有 skill.json', () => {
  const skillDirs = [...listDirs('skills')];
  for (const domain of listDirs('src/features')) {
    if (isDir(`${domain}skills`)) skillDirs.push(...listDirs(`${domain}skills`));
    for (const sub of listDirs(domain)) {
      if (isDir(`${sub}skills`)) skillDirs.push(...listDirs(`${sub}skills`));
    }
  }
  const missing = skillDirs.filter((dir) => !existsSync(abs(`${dir}skill.json`)));
  assert.deepEqual(missing, [], '技能目录缺 skill.json，装载器会跳过它');
});

console.log(`结构回归：${checks} 项通过`);
