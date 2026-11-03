#!/usr/bin/env node
/**
 * 发布一个版本：打 tag → 打包 → 生成 latest.yml。
 *
 * 铁律：**只在本脚本被显式执行时才发版**。不做 git hook、不做 CI 定时任务，
 * 也不在应用启动时检查「该不该发版」。版本号由 package.json 决定，
 * 所以「发版」这个动作永远是人先改版本号、再跑这个脚本。
 *
 * 用法：
 *   npm run release          打包并打 tag（不上传）
 *   npm run release -- --push 连 tag 一起推到远端
 *
 * 上传不在这里做：放哪个服务器、用什么凭证，因人而异。脚本最后会打印
 * 该把哪些文件传到哪，照着做即可。
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUSH = process.argv.includes('--push');
const DRY = process.argv.includes('--dry');

function run(command, args, options = {}) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+/.test(version)) {
  console.error(`package.json 的 version 不是语义化版本：${version}`);
  process.exit(1);
}
const tag = `v${version}`;

// 1. 工作区必须干净：带着未提交的改动发版，装上去的代码和 tag 不是一回事
const dirty = git(['status', '--porcelain']);
if (dirty) {
  console.error('有未提交的改动，先提交再发版：\n' + dirty);
  process.exit(1);
}

// 2. tag 不能重名：同一个版本号发两次，用户那边永远只会拿到第一次的包
const existing = git(['tag', '--list', tag]);
if (existing) {
  console.error(`tag ${tag} 已存在。要发新版，先改 package.json 的 version。`);
  process.exit(1);
}

// 3. 跑一遍测试与体检：坏了不发版
console.log('\n— 测试与数据库体检 —');
run('npm', ['test']);

// 4. 打包
console.log('\n— 打包 —');
const releaseDir = path.join(ROOT, 'release');
rmSync(releaseDir, { recursive: true, force: true });
run('npx', ['electron-builder', '--win', '--publish', 'never']);

// 5. 生成 latest.yml。
// `--publish never` 不会产出它，而没有它 electron-updater 找不到新版本；
// 自己算 sha512 与体积，字段与 electron-builder 生成的完全一致。
writeLatestYml(releaseDir, version);

if (DRY) {
  console.log('\n（--dry：跳过打 tag 与推送）');
  process.exit(0);
}

// 6. 打 tag
console.log('\n— 打 tag —');
run('git', ['tag', '-a', tag, '-m', `织星 Starmix ${version}`]);
if (PUSH) {
  run('git', ['push', 'origin', tag]);
} else {
  console.log(`tag ${tag} 已打在本地。要推送：git push origin ${tag}`);
}

// 7. 告诉人该传什么
if (!existsSync(releaseDir)) {
  console.error('release/ 目录不存在，打包可能失败了');
  process.exit(1);
}
const files = readdirSync(releaseDir).filter((name) => statSync(path.join(releaseDir, name)).isFile());
const latest = files.find((name) => name === 'latest.yml');
const installer = files.filter((name) => /\.exe$/.test(name));

console.log('\n— 产物 —');
for (const name of files) {
  const size = statSync(path.join(releaseDir, name)).size;
  console.log(`  ${name}  ${(size / 1024 / 1024).toFixed(1)} MB`);
}

if (!latest) {
  console.error('\n没有 latest.yml：electron-updater 靠它判断版本，这次发布不完整。');
  process.exit(1);
}

console.log(`
— 上传 —

把 release/ 里这几个文件一起放到「设置 → 更新」配的地址对应的目录：

  ${latest}${installer.length ? `\n  ${installer.join('\n  ')}` : ''}

缺任何一个，用户那边要么检查不到新版本，要么下载下来装不上。
上传完成后，应用里点「检查更新」就能看到 ${version}。
`);


/**
 * 写 latest.yml：electron-updater 检查更新时读的唯一文件。
 * 字段固定：version / files[] / path / sha512 / blockMapSize / releaseDate。
 * sha512 用 base64（不是 hex）——这是 updater 的既定格式，改了它认不出。
 */
function writeLatestYml(dir, version) {
  const installer = readdirSync(dir).find((name) => name.endsWith('.exe'));
  if (!installer) {
    console.error('release/ 里没有安装包，无法生成 latest.yml');
    process.exit(1);
  }
  const exePath = path.join(dir, installer);
  const blockmapPath = `${exePath}.blockmap`;

  const sha512 = createHash('sha512').update(readFileSync(exePath)).digest('base64');
  const size = statSync(exePath).size;
  const blockMapSize = existsSync(blockmapPath) ? statSync(blockmapPath).size : null;

  const lines = [
    `version: ${version}`,
    'files:',
    `  - url: ${installer}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
  ];
  if (blockMapSize) lines.push(`    blockMapSize: ${blockMapSize}`);
  lines.push(`path: ${installer}`, `sha512: ${sha512}`);
  if (blockMapSize) lines.push(`blockMapSize: ${blockMapSize}`);
  lines.push(`releaseDate: ${new Date().toISOString()}`);

  writeFileSync(path.join(dir, 'latest.yml'), `${lines.join('\n')}\n`, 'utf8');
  console.log(`\n已生成 latest.yml（${installer}）`);
}
