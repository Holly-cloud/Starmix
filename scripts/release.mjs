#!/usr/bin/env node
/**
 * 发布一个版本：打 tag → 打包 → 生成 latest.yml。
 *
 * 铁律：**只在本脚本被显式执行时才发版**。不做 git hook、不做 CI 定时任务，
 * 也不在应用启动时检查「该不该发版」。版本号由 package.json 决定，
 * 而版本号的任何变化都必须先由用户批准，并登记进 version-approvals.json——
 * 没登记的版本，本脚本第一道闸就拒绝。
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
import { checkVersion, explain } from './check-version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUSH = process.argv.includes('--push');
const DRY = process.argv.includes('--dry');

/**
 * Windows 上 npm / npx 是 .cmd 批处理，execFileSync 直接调会 ENOENT
 * （CreateProcess 不认 .cmd），只有它们需要经 cmd.exe 走一遍。
 * git 是真 exe，直接调——绕开 cmd 也就绕开了它那套引号规则。
 */
const isWin = process.platform === 'win32';

function run(command, args, options = {}) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const shim = isWin && (command === 'npm' || command === 'npx');
  if (shim) {
    // 经 cmd.exe 传递时参数里的空格会被拆开，与其猜引号不如直接拒绝
    const spaced = args.find((arg) => /\s/.test(arg));
    if (spaced) throw new Error(`不能把带空格的参数交给 ${command}：${spaced}`);
    execFileSync('cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], {
      cwd: ROOT,
      stdio: 'inherit',
      ...options,
    });
    return;
  }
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

// 0. 版本号必须已获用户批准：这是用户立的规矩，不能靠记性守
const approval = checkVersion(version);
if (!approval.ok) {
  console.error(`\n${explain(version)}`);
  process.exit(1);
}
console.log(`版本号 ${version} 已获批准（${approval.entry.approvedAt}）`);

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
try {
  rmSync(releaseDir, { recursive: true, force: true });
} catch (error) {
  // Windows 上最常见的原因：上一次打包的 release/win-unpacked 正在运行，
  // app.asar 被进程占着。这时候继续打包只会得到 EBUSY 的一堆栈，看不懂。
  console.error(
    `\n清不掉 release/：${error instanceof Error ? error.message : String(error)}\n` +
      '如果之前从 release/win-unpacked 里启动过应用，先把它关掉；杀毒软件正在扫描也会占用。',
  );
  process.exit(1);
}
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
