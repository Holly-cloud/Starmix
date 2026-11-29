#!/usr/bin/env node
/**
 * 打包入口。release/ 里只放准备交付的那一份，不再堆 release-icon2、release-icon3。
 *
 * 三件事在这里收掉：
 *
 * 1. 上一版程序还开着会占住 app.asar，electron-builder 删不掉旧目录就报 EBUSY。
 *    以前的处理是「换个输出目录」——绕一次，硬盘上多 458MB。现在先结束进程。
 *
 * 2. 构建一律在 .tmp/build-<时间>/ 里做，win-unpacked 这种 350MB 的中间产物不落进
 *    release/。构建完只把安装包与 blockmap 拷进 release/，临时目录随即删掉。
 *    release/ 于是长期只有 ~120MB，也不会再因为里面的 exe 被占用而卡住下一次打包。
 *
 * 3. 要留着 win-unpacked 做冒烟测试，用 --trial：目录会保留并打印路径，
 *    验完 npm run clean。
 *
 * 4. 顺手写 latest.yml。electron-builder 只在配了 publish 渠道时才生成它，
 *    而我们一律 --publish never；缺这一份，局域网/互联网更新都会报「已是最新」，
 *    因为客户端拿不到版本号。生成逻辑在 src/platform/updater/latest-yml.mjs，与发布脚本同一份。
 *
 * 用法：
 *   node scripts/tools/pack.mjs             构建 + 把安装包拷进 release/，临时目录删掉
 *   node scripts/tools/pack.mjs --trial     只构建到 .tmp/build-<时间>/，保留供测试
 *   node scripts/tools/pack.mjs --keep      同正式包，但保留临时目录
 */

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeLatestYml } from '../../src/platform/updater/latest-yml.mjs';
import { build } from 'electron-builder';
import { updateVersion } from '../../src/platform/updater/version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const TRIAL = argv.includes('--trial');
const KEEP = argv.includes('--keep') || TRIAL;
const APP = '织星Starmix.exe';

function stamp() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

function human(bytes) {
  return `${(bytes / 1024 ** 2).toFixed(0)}MB`;
}

// --- 1. 清场：上一版程序开着，会占住 app.asar ---------------------------------
const kill = spawnSync('taskkill', ['/F', '/IM', APP], { encoding: 'buffer' });
if (kill.status === 0) {
  console.log(`已结束正在运行的 ${APP}（它占着 app.asar，不关掉打包会失败）`);
} else if (kill.status !== 128) {
  console.log(`提示：结束 ${APP} 时返回 ${kill.status}，如果是权限问题请手动关掉再打包`);
}

// --- 2. 构建到临时目录 --------------------------------------------------------
const stage = path.join(ROOT, '.tmp', `build-${stamp()}`);
mkdirSync(stage, { recursive: true });
console.log(`构建目录：${path.relative(ROOT, stage)}`);

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.releaseVersion ?? pkg.version;
if (pkg.version !== updateVersion(version)) throw new Error('发行号与内部更新版本号不一致');
try {
  await build({
    projectDir: ROOT,
    win: ['nsis'],
    x64: true,
    publish: 'never',
    config: {
      extends: path.join(ROOT, 'electron-builder.yml'),
      directories: { output: stage },
      buildVersion: version,
      extraMetadata: version !== pkg.version ? { shortVersionWindows: version } : {},
      win: { artifactName: '${productName}-' + version + '-${arch}.${ext}' },
    },
    // NSIS 注册表和安装包属性也显示用户批准的发行号。
    effectiveOptionComputed: async ([defines, commands]) => {
      if (version === pkg.version) return false;
      defines.VERSION = version;
      commands.VIProductVersion = version.split('.').length === 4 ? version : version + '.0';
      commands.VIAddVersionKey = commands.VIAddVersionKey.map(value =>
        value.replace(/(ProductVersion ")[^"]+("$)/, (_match, before, after) => before + version + after));
      return false;
    },
  });
} catch (error) {
  console.error('打包失败：', error);
  console.error('构建目录保留在 ' + path.relative(ROOT, stage));
  process.exit(1);
}

const artifacts = readdirSync(stage).filter((f) => f.endsWith('.exe') || f.endsWith('.exe.blockmap'));
if (!artifacts.length) {
  console.error('\n构建结束但没找到安装包，检查上面的日志。');
  process.exit(1);
}

// --- 3. 试打：留着目录 --------------------------------------------------------
if (TRIAL) {
  for (const name of artifacts) {
    console.log(`\n${path.relative(ROOT, path.join(stage, name))}  ${human(statSync(path.join(stage, name)).size)}`);
  }
  console.log('这是试打目录，验完执行 npm run clean。');
  process.exit(0);
}

// --- 4. 正式包：只把交付物拷进 release/ ---------------------------------------
const releaseDir = path.join(ROOT, 'release');
mkdirSync(releaseDir, { recursive: true });
for (const name of artifacts) {
  copyFileSync(path.join(stage, name), path.join(releaseDir, name));
  console.log(`\nrelease/${name}  ${human(statSync(path.join(releaseDir, name)).size)}`);
}

// latest.yml 放在最后写：它要算 sha512，得等安装包落地
try {
  const latest = await writeLatestYml(releaseDir, version);
  console.log(`release/latest.yml  ${latest.version} · ${latest.file}`);
} catch (error) {
  console.error(`\n生成 latest.yml 失败：${error.message}`);
  console.error('没有它，别的设备检查更新只会得到「已是最新」，这份包不能用来更新。');
  process.exit(1);
}

if (!KEEP) {
  // 删除临时目录要小心：Windows 上 rmSync(recursive) 碰到被占用的文件会
  // 「删一半」——能删的先删掉，剩下的留在原地。那样留下的目录看着像完整的
  // win-unpacked，实际是碎的（icudtl.dat、locales/ 全没了，exe 起不来），
  // 下次有人拿它做冒烟测试会得出「打包坏了」的错误结论。
  //
  // 所以顺序是：先删最外层的 exe/blockmap（它们一定没被占用），
  // 再删 win-unpacked；删不掉就整个改名成 .stale- 后缀隔离掉，
  // 让人一眼看出这是残骸而不是可用的构建目录。npm run clean 会收掉它们。
  try {
    for (const name of readdirSync(stage)) {
      if (name.endsWith('.exe') || name.endsWith('.exe.blockmap')) {
        rmSync(path.join(stage, name), { force: true });
      }
    }
  } catch {
    // 拷出来的 exe 被占用就跳过，后面整目录处理
  }

  try {
    rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    console.log('临时构建目录已删除。');
  } catch (error) {
    // 删不干净不算打包失败：安装包已经拷进 release/ 了。
    // 但必须留个记号：残留目录看着像完整的 win-unpacked，实际是碎的
    // （icudtl.dat、locales/、ffmpeg.dll 全没了），exe 起不来。
    // 谁拿它做冒烟测试会得出「打包坏了」的错误结论。
    //
    // 改名隔离在 Windows 上行不通：目录里有打开的文件句柄时，
    // 连改名都会被 EPERM 挡掉。所以改成在目录里写一个标记文件。
    try {
      writeFileSync(
        path.join(stage, '这是删除失败的残骸.txt'),
        [
          '这个目录是打包临时目录删除失败留下的残骸，不是可用的构建目录。',
          '',
          '它缺 icudtl.dat、locales/、ffmpeg.dll 等运行时文件，',
          '里面的 exe 起不来（报 ICU 错误）。',
          '',
          '不要拿它做冒烟测试。',
          '等占用它的进程退出后，执行 npm run clean 收掉。',
          '',
          `删除失败原因：${error.code || 'unknown'}`,
          `时间：${new Date().toISOString()}`,
        ].join('\n'),
        'utf8',
      );
      console.log(`临时构建目录没删干净（${error.code || 'unknown'}），已留下标记文件：`);
      console.log(`  ${path.relative(ROOT, path.join(stage, '这是删除失败的残骸.txt'))}`);
      console.log('它是删除失败的残骸，不能用来测试。npm run clean 会收掉。');
    } catch {
      console.log(`临时构建目录没删干净（${error.code || 'unknown'}），npm run clean 会收掉剩下的。`);
    }
  }
} else {
  console.log(`临时构建目录保留：${path.relative(ROOT, stage)}`);
}

// 顺手提醒：release/ 里如果还躺着旧的 win-unpacked（老版本留下的），会白白占 350MB
const legacy = path.join(releaseDir, 'win-unpacked');
if (existsSync(legacy)) {
  console.log('注意：release/win-unpacked 是老布局留下的中间产物，执行 npm run clean 清掉。');
}
