#!/usr/bin/env node
/**
 * 回收构建与自检产物。
 *
 * 为什么要有这个脚本：打包一次往磁盘写 458MB，上一版程序还开着就删不掉旧目录，
 * 于是换名字 release-icon2、release-icon3……一夜之间五个目录 3GB；界面自检截图
 * 也一张张丢在项目根。靠「记得清理」不管用，所以把范围写死在这里，一条命令收干净。
 *
 * 只认白名单，绝不按通配符乱删：
 *   release-*              试打目录（release/ 永远保留）
 *   release/win-unpacked   老布局留下的中间产物（新流程只把安装包放进 release/）
 *   preview-*.png          根目录的界面自检截图
 *   .tmp/                  临时构建与截图
 *   *.stale                打包时删不掉的构建残骸（已隔离，等回收）
 *
 * 用法：
 *   npm run clean -- --dry-run    只列出来，不删
 *   npm run clean                 删上面五类
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');

function sizeOf(target) {
  const stat = statSync(target);
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(target).reduce((sum, name) => sum + sizeOf(path.join(target, name)), 0);
}

function human(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 试打目录长什么样：名字以 release 开头、不是 release 本身、里面有 win-unpacked 或安装包 */
function isTrialBuild(name) {
  if (!/^release/i.test(name) || name === 'release') return false;
  const full = path.join(ROOT, name);
  if (!statSync(full).isDirectory()) return false;
  const children = readdirSync(full);
  return children.includes('win-unpacked') || children.some((f) => f.endsWith('.exe'));
}

function collect() {
  const targets = [];

  for (const name of readdirSync(ROOT)) {
    if (isTrialBuild(name)) targets.push({ label: name, full: path.join(ROOT, name) });
  }

  for (const name of readdirSync(ROOT)) {
    if (!name.startsWith('preview-') || !name.endsWith('.png')) continue;
    const full = path.join(ROOT, name);
    if (statSync(full).isFile()) targets.push({ label: name, full });
  }

  const tmp = path.join(ROOT, '.tmp');
  if (existsSync(tmp)) targets.push({ label: '.tmp/', full: tmp });

  // pack.mjs 删不掉的构建目录会被改名成 *.stale 隔离起来。
  // 它们是删除失败的残骸（缺 icudtl.dat、locales/ 等），绝不能拿去当构建目录用。
  for (const name of readdirSync(ROOT)) {
    if (!name.endsWith('.stale')) continue;
    const full = path.join(ROOT, name);
    if (statSync(full).isDirectory()) targets.push({ label: `${name}/`, full });
  }

  // 新布局不会在这里产出 win-unpacked（它在 .tmp 里），留下的都是旧版残留，一律清掉
  const unpacked = path.join(ROOT, 'release', 'win-unpacked');
  if (existsSync(unpacked)) targets.push({ label: 'release/win-unpacked/', full: unpacked });

  return targets;
}

const targets = collect();

/** .tmp 是长期使用的工作目录：清理只清内容，不删文件夹本身 */
function ensureTmp() {
  mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
}

if (!targets.length) {
  ensureTmp();
  console.log('没有需要清理的东西。');
  process.exit(0);
}

let total = 0;
const rows = [];
for (const target of targets) {
  const bytes = sizeOf(target.full);
  total += bytes;
  rows.push({ ...target, bytes });
}

// 兜底：任何一项不在项目目录内，或就是项目目录本身，都不许删
for (const row of rows) {
  const rel = path.relative(ROOT, row.full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    console.error(`拒绝越界删除：${row.full}`);
    process.exit(1);
  }
}

rows.sort((a, b) => b.bytes - a.bytes);
for (const row of rows) {
  console.log(`${DRY ? '  ' : '删'} ${row.label.padEnd(46)} ${human(row.bytes).padStart(9)}`);
}
console.log(`\n合计 ${rows.length} 项，${human(total)}${DRY ? '（预演，未删除）' : ''}`);

if (DRY) process.exit(0);

// 逐个文件删，而不是整棵树一把 rm。
// Windows 上只要有一个文件被别的进程打开（app.asar 经常被映射），整棵树都会删失败，
// 结果 300MB 的目录因为 11MB 的文件一格没动。分开删就能把能删的都拿回来，
// 剩几个被占用的文件留着，下次或重启后再跑一遍即可。
const stuck = [];

function removeTree(target) {
  let stat;
  try {
    stat = lstatSync(target);
  } catch {
    return;
  }
  if (stat.isDirectory()) {
    for (const name of readdirSync(target)) removeTree(path.join(target, name));
    try {
      rmdirSync(target);
    } catch (error) {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') stuck.push({ target, error });
    }
    return;
  }
  try {
    rmSync(target, { force: true });
  } catch (error) {
    stuck.push({ target, error });
  }
}

for (const row of rows) removeTree(row.full);

ensureTmp();

if (stuck.length) {
  const sample = stuck[0];
  const restingBytes = stuck.reduce((sum, item) => sum + (existsSync(item.target) ? sizeOf(item.target) : 0), 0);
  console.log(`\n删除了 ${human(total - restingBytes)}。`);
  console.log(`${stuck.length} 个文件被别的进程占用，留着 ${human(restingBytes)}：`);
  console.log(`  ${path.relative(ROOT, sample.target)}（${sample.error.code || sample.error.message}）`);
  console.log('  占用 app.asar 的通常是正在运行的程序或安全扫描，关掉后再跑一次即可。');
  process.exit(1);
}

console.log('\n清理完成。');
