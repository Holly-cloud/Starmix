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
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVersion, explain } from './check-version.mjs';
import { writeLatestYml } from '../../src/platform/updater/latest-yml.mjs';
import { updateVersion } from '../../src/platform/updater/version.mjs';
import semver from 'semver';
import { extractFile } from '@electron/asar';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';
import { seedDemo } from '../../db/seed.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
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
const version = pkg.releaseVersion ?? pkg.version;
if (!semver.valid(pkg.version) || pkg.version !== updateVersion(version)) {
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

// out/ 不纳入 Git，必须从当前提交重新构建，不能把旧产物打进新版本。
console.log('\n— 构建当前提交 —');
run('npm', ['run', 'build']);

// 4. 打包
// 交给 scripts/tools/pack.mjs：它在 .tmp 里构建，只把安装包拷进 release/。
// 这里不再整目录 rm release/ —— 里面的 win-unpacked 一旦被进程占着（app.asar 被映射），
// 整个目录就删不掉，发版会卡在一个和发布无关的错误上。
// 只清掉同名的旧交付物：旧 exe 留在原地，更新检查会误判「已经是最新」。
console.log('\n— 打包 —');
const releaseDir = path.join(ROOT, 'release');
if (existsSync(releaseDir)) {
  for (const name of readdirSync(releaseDir)) {
    if (name.endsWith('.exe') || name.endsWith('.blockmap') || name === 'latest.yml') {
      rmSync(path.join(releaseDir, name), { force: true });
    }
  }
}
run('node', ['scripts/tools/pack.mjs']);

// 打包会备齐 NSIS 编译器；在同样的宏上验证覆盖安装与卸载时序。
// 仅解包并启动应用无法发现旧卸载器在新文件落地之后继续删目录的问题。
console.log('\n— 安装器升级与卸载回归 —');
run('npm', ['run', 'test:installer']);

// 5. latest.yml。
// pack.mjs 已经顺手写过了（同一份实现），这里再确认一次：发版脚本要自己保证
// 产物完整，不能依赖上游脚本的版本。没有它 electron-updater 找不到新版本。
const written = await writeLatestYml(releaseDir, version);
console.log(`\nlatest.yml 已就绪（${written.version} · ${written.file}）`);

// 6. 验包：安装包必须真的能跑起来。
//
// electron-builder 退出码为 0 不代表包能用——它只保证「文件凑齐了」。
// 曾经踩过：打包脚本收尾删临时目录时删了一半，win-unpacked 里剩的是个残骸
// （icudtl.dat、locales/、ffmpeg.dll 全没了），看着像完整目录，exe 却起不来。
//
// 所以这里把安装包解开，逐项检查运行时文件在不在，再真的把 exe 跑一遍自检。
// 少任何一项都不发版——发出去的包用户装上打不开，比晚发半小时糟得多。
console.log('\n— 验包 —');
const verify = await verifyInstaller(releaseDir);
console.log(`  包内 ${verify.files} 个文件，运行时文件齐全，${verify.skills} 套技能已打进`);
console.log(`  启动自检：${verify.qa}（${verify.frames} 张帧截图）`);
console.log('  安装包可运行');

if (DRY) {
  console.log('\n（--dry：跳过打 tag 与推送）');
  process.exit(0);
}

// 7. 打 tag
console.log('\n— 打 tag —');
run('git', ['tag', '-a', tag, '-m', `织星 Starmix ${version}`]);
if (PUSH) {
  run('git', ['push', 'origin', tag]);
} else {
  console.log(`tag ${tag} 已打在本地。要推送：git push origin ${tag}`);
}

// 8. 告诉人该传什么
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

/** 数一个目录里有多少个文件（递归） */
function countFiles(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFiles(full);
    else if (entry.isFile()) total += 1;
  }
  return total;
}

/**
 * 验包：把安装包解开，检查运行时文件在不在，再真的把 exe 跑一遍自检。
 *
 * 为什么非做不可：electron-builder 退出码为 0 只说明「文件凑齐了」，
 * 不说明「装上能跑」。曾踩过：打包脚本收尾删临时目录时删了一半，
 * win-unpacked 里剩的是个残骸（icudtl.dat、locales/、ffmpeg.dll 全没了），
 * 看着像完整目录，exe 却报 ICU 错误起不来。
 *
 * 少任何一项都直接抛错退出——发出去的包用户装上打不开，比晚发半小时糟得多。
 */
async function verifyInstaller(dir) {
  const sevenZip = path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
  if (!existsSync(sevenZip)) {
    throw new Error(`找不到 7za.exe（${sevenZip}），无法验包`);
  }

  const installer = readdirSync(dir).find((name) => /\.exe$/.test(name));
  if (!installer) {
    throw new Error('release/ 里没有安装包，无法验包');
  }

  const stage = path.join(ROOT, '.tmp', `verify-${Date.now()}`);
  mkdirSync(stage, { recursive: true });
  try {
    // 解开 NSIS 包：$PLUGINSDIR 之外的文件就是安装后的程序目录
    execFileSync(sevenZip, ['x', path.join(dir, installer), `-o${stage}`, '-y'], {
      cwd: ROOT,
      stdio: 'pipe',
    });

    // 运行时必需文件：少任何一个 exe 都起不来
    const required = [
      'icudtl.dat',
      'resources.pak',
      'ffmpeg.dll',
      'v8_context_snapshot.bin',
      'snapshot_blob.bin',
      'locales/zh-CN.pak',
      'resources/app.asar',
      'resources/db/migrations/0001_init.sql',
    ];
    const missing = required.filter((name) => !existsSync(path.join(stage, name)));
    if (missing.length) {
      throw new Error(`安装包缺少运行时文件：${missing.join('、')}`);
    }

    const packagedMetadata = JSON.parse(extractFile(path.join(stage, 'resources', 'app.asar'), 'package.json').toString('utf8'));
    if (packagedMetadata.version !== updateVersion(version) ||
        (packagedMetadata.releaseVersion ?? packagedMetadata.version) !== version) {
      throw new Error('包内发行号或更新版本号与当前批准的发行号不一致');
    }

    // 技能目录必须进包：它是运行时要读的资源，漏了工作台就是空的
    const skillsDir = path.join(stage, 'resources', 'skills');
    const skills = existsSync(skillsDir) ? readdirSync(skillsDir) : [];
    if (!skills.length) {
      throw new Error('安装包里没有 skills 目录：技能没被打进去，工作台会是空的');
    }

    // 真的跑一遍：起自检流程，它有明确的退出点。
    // 必须给独立的配置目录与数据库：打包版默认读 %APPDATA% 里的真实数据，
    // 那里可能没有集，四枚模块入口会处于禁用态，自检第一条断言就挂——
    // 看起来像「包坏了」，其实是环境不对。
    const appExe = readdirSync(stage).find((name) => name.endsWith('.exe'));
    const shotDir = path.join(stage, 'frames');
    mkdirSync(shotDir, { recursive: true });
    const cfgDir = path.join(stage, 'cfg');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      path.join(cfgDir, 'config.json'),
      JSON.stringify({ version: 2, providers: [], bindings: {}, general: {} }),
      'utf8',
    );

    const dbPath = path.join(stage, 'test.db');
    const db = openDatabase(dbPath);
    try { applyMigrations(db); seedDemo(db); } finally { db.close(); }
    const mediaDir = path.join(stage, 'media');
    mkdirSync(mediaDir, { recursive: true });

    const env = {
      ...process.env,
      STARMIX_QA: 'rail-anim',
      STARMIX_SHOT: path.join(shotDir, 'probe.png'),
      STARMIX_CONFIG_DIR: cfgDir,
      STARMIX_DB: dbPath,
      STARMIX_MEDIA_DIR: mediaDir,
      STARMIX_QA_ARTIFACT_DIR: shotDir,
    };
    delete env.ELECTRON_RUN_AS_NODE;

    const out = execFileSync(path.join(stage, appExe), [], {
      cwd: stage,
      env,
      stdio: 'pipe',
      encoding: 'utf8',
      timeout: 120_000,
    });

    // 自检必须给出明确的通过结论：只跑了一半（结构对了、动效没跑）不算过
    if (!out.includes('通过：无半截字，无跳帧')) {
      throw new Error(`打包版自检没有跑完，输出：\n${out.trim().split('\n').slice(-6).join('\n')}`);
    }
    const frames = readdirSync(shotDir).filter((name) => name.endsWith('.png'));
    if (frames.length < 5) {
      throw new Error(`打包版自检只产出 ${frames.length} 张截图（应为 5 张），流程可能中断了`);
    }

    const count = countFiles(stage);
    return { files: count, qa: '通过', skills: skills.length, frames: frames.length };
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true, maxRetries: 8, retryDelay: 800 });
    } catch {
      // 删不掉就留给 npm run clean
    }
  }
}
