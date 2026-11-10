// 真实 NSIS 宏的隔离回归。只在 .tmp 内运行，不安装应用、不碰真实注册表或数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
if (process.platform !== 'win32') throw Error('安装器回归需要 Windows');
const nsisCache = path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', 'nsis');
const compilerRoot = (fs.existsSync(nsisCache) ? fs.readdirSync(nsisCache) : []).map(name => path.join(nsisCache, name)).find(dir => fs.existsSync(path.join(dir, 'makensis.exe')));
if (!compilerRoot) throw Error('缺少 NSIS 编译器，请先执行 npm run pack:trial');
fs.mkdirSync(path.join(root, '.tmp'), { recursive: true });
const scratch = fs.mkdtempSync(path.join(root, '.tmp', 'installer-test-'));
const current = fs.readFileSync(path.join(root, 'build/installer.nsh'), 'utf8');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const bounded = file => {
  const resolved = path.resolve(file);
  assert.ok(resolved.startsWith(scratch + path.sep), '禁止操作隔离目录外的文件：' + resolved);
  return resolved;
};
const quote = value => value.replaceAll('$', '$$').replaceAll('"', '$\\"');
const psQuote = value => "'" + value.replaceAll("'", "''") + "'";
const run = (exe, args) => new Promise((resolve, reject) => {
  const child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', bytes => output += bytes); child.stderr.on('data', bytes => output += bytes);
  const timer = setTimeout(() => { child.kill(); reject(Error('NSIS 回归超时：' + output)); }, 25000);
  child.once('error', error => { clearTimeout(timer); reject(error); });
  child.once('exit', code => { clearTimeout(timer); resolve({ code, output }); });
});
function fixture(name, source = current, mode = 'uninstall', hook = 'customUnInstallCheck', oldExit = 0) {
  const dir = bounded(path.join(scratch, name)); fs.mkdirSync(dir, { recursive: true });
  const install = bounded(path.join(dir, '安装目录'));
  const data = bounded(path.join(dir, 'data')); const cache = bounded(path.join(dir, 'cache')); const temp = bounded(path.join(dir, 'temp'));
  for (const folder of [install, data, cache, temp]) { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'keep.txt'), 'fixture'); }
  const exe = bounded(path.join(install, '织星Starmix.exe')); fs.writeFileSync(exe, 'old-version');
  const pending = bounded(path.join(temp, 'starmix-uninstall-cleanup.cmd'));
  // 仅把内置数据/缓存/临时路径映射到 .tmp；安装目录由 fixture 的 InstallDir 固定。
  let isolated = source.replaceAll('$LOCALAPPDATA\\starmix-updater', quote(cache)).replaceAll('$APPDATA\\starmix', quote(data)).replaceAll('$TEMP', quote(temp));
  assert.ok(!isolated.includes('$LOCALAPPDATA') && !isolated.includes('$APPDATA') && !isolated.includes('$TEMP'));
  if (mode === 'legacy') {
    // 保留旧批处理的实际写入，阻止执行其递归删除；检查卸载返回后它仍然存在。
    assert.ok(isolated.includes('ExecShell "open" "$R9" "" SW_HIDE'));
    isolated = isolated.replace('ExecShell "open" "$R9" "" SW_HIDE', 'WriteINIStr "$EXEDIR\\scheduled.ini" "cleanup" "script" "$R9"');
  }
  // 安装侧清空数据前会结束运行中的程序；测试机不装真应用，替换成空操作，
  // 免得回归把自己/用户的正在运行的 Starmix 杀掉。旧版脚本没有这段，跳过即可。
  const killLine = /nsExec::ExecToLog '\s*"\$SYSDIR\\taskkill\.exe".*?'\r?\n\s*Pop \$0/;
  if (killLine.test(isolated)) isolated = isolated.replace(killLine, 'StrCpy $0 "stubbed-kill"');
  const include = bounded(path.join(dir, 'isolated.nsh')); fs.writeFileSync(include, isolated);
  const setup = bounded(path.join(dir, 'setup.exe')); const uninstall = bounded(path.join(dir, 'uninstall.exe'));
  const link = bounded(path.join(dir, 'Starmix.lnk'));
  const header = ['Unicode true', 'Name "Starmix isolated installer QA"', `OutFile "${quote(setup)}"`, `InstallDir "${quote(install)}"`, 'RequestExecutionLevel user', 'SilentInstall silent', 'SilentUnInstall silent', '!include "LogicLib.nsh"', '!include "FileFunc.nsh"'];
  let body;
  if (mode === 'upgrade') {
    body = [`!include "${quote(include)}"`, 'Section', `StrCpy $R0 "${oldExit}"`, 'ClearErrors', `!insertmacro ${hook}`, 'SetOutPath $INSTDIR', 'FileOpen $0 "$INSTDIR\\织星Starmix.exe" w', 'FileWrite $0 "new-version"', 'FileClose $0', `CreateShortCut "${quote(link)}" "$INSTDIR\\织星Starmix.exe"`, 'SectionEnd'];
  } else if (mode === 'install') {
    // 安装侧：onInit 解析参数，写入新程序后执行清空钩子（与真实模板的先后一致）
    body = [`!include "${quote(include)}"`, 'Function .onInit', '!insertmacro customInit', 'FunctionEnd',
      'Section', 'SetOutPath $INSTDIR', 'FileOpen $0 "$INSTDIR\\织星Starmix.exe" w', 'FileWrite $0 "new-version"', 'FileClose $0',
      '!insertmacro customInstall', 'SectionEnd'];
  } else if (mode === 'install-ui') {
    // 只编译不运行：验证「清空数据」那一页能塞进真实的页序里（静默夹具跑不到这段）
    body = [`!include "${quote(include)}"`, '!insertmacro MUI_LANGUAGE "SimpChinese"',
      '!insertmacro MUI_PAGE_DIRECTORY', '!insertmacro customPageAfterChangeDir', '!insertmacro MUI_PAGE_INSTFILES',
      'Section', 'SectionEnd'];
  } else {
    body = ['!define BUILD_UNINSTALLER', `!include "${quote(include)}"`, '!insertmacro MUI_LANGUAGE "SimpChinese"', 'Function un.onInit', '!insertmacro customUnInit', 'FunctionEnd', 'Section', `WriteUninstaller "${quote(uninstall)}"`, 'SectionEnd', 'Section "Uninstall"', 'SetOutPath $INSTDIR', '!insertmacro customUnInstall', 'SectionEnd'];
  }
  const nsi = bounded(path.join(dir, 'fixture.nsi')); fs.writeFileSync(nsi, header.concat(body).join('\r\n'));
  try { execFileSync(path.join(compilerRoot, 'makensis.exe'), ['-V2', '-INPUTCHARSET', 'UTF8', nsi], { windowsHide: true, env: { ...process.env, NSISDIR: compilerRoot }, stdio: 'pipe' }); }
  catch (error) { throw Error('NSIS 编译失败：' + String(error.stdout) + String(error.stderr)); }
  return { dir, install, data, cache, temp, exe, pending, setup, uninstall, link };
}
async function hold(file, dir) {
  const ready = bounded(path.join(dir, 'lock-ready'));
  const source = `$lock=[IO.File]::Open(${psQuote(file)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);[IO.File]::WriteAllText(${psQuote(ready)},'ready');try{Start-Sleep -Seconds 5}finally{$lock.Dispose()}`;
  const child = spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', resolve));
  for (let i = 0; i < 100 && !fs.existsSync(ready); i++) await delay(30);
  assert.ok(fs.existsSync(ready), '测试锁未能创建');
  return async () => { child.kill(); await exited; };
}
let checks = 0;
async function check(name, fn) { await fn(); checks++; console.log('  ok   ' + name); }
await check('旧版会在升级卸载返回后留下删除同一路径的延迟批处理', async () => {
  const legacy = execFileSync('git', ['show', 'v0.1.3.3:build/installer.nsh'], { cwd: root, encoding: 'utf8' });
  const item = fixture('legacy', legacy, 'legacy'); assert.equal((await run(item.setup, ['/S'])).code, 0);
  const unlock = await hold(item.exe, item.dir);
  try {
    assert.equal((await run(item.uninstall, ['/S', '--updated', '_?=' + item.install])).code, 0);
    assert.ok(fs.existsSync(item.pending)); assert.ok(fs.existsSync(path.join(item.dir, 'scheduled.ini')));
    // FileWrite 使用系统 ANSI 编码；目标路径中只核对 ASCII 命令，不执行此脚本。
    const batch = fs.readFileSync(item.pending).toString('latin1');
    assert.ok(batch.includes('ping 127.0.0.1 -n 3')); assert.ok(batch.includes('rd /s /q '));
  } finally { await unlock(); }
});
await check('更新卸载即使带 /PURGE 也保留数据、安装目录和安装包缓存，不安排后台清理', async () => {
  const item = fixture('updated'); assert.equal((await run(item.setup, ['/S'])).code, 0);
  const unlock = await hold(item.exe, item.dir);
  try {
    assert.equal((await run(item.uninstall, ['/S', '--updated', '/PURGE', '_?=' + item.install])).code, 0);
    assert.ok(fs.existsSync(item.exe)); assert.ok(fs.existsSync(path.join(item.data, 'keep.txt'))); assert.ok(fs.existsSync(path.join(item.cache, 'keep.txt'))); assert.equal(fs.existsSync(item.pending), false);
  } finally { await unlock(); }
});
for (const purge of [false, true]) await check(purge ? '主动彻底卸载才删除数据' : '普通卸载同步删程序和缓存，保留数据', async () => {
  const item = fixture(purge ? 'purge' : 'normal'); assert.equal((await run(item.setup, ['/S'])).code, 0);
  assert.equal((await run(item.uninstall, ['/S', ...(purge ? ['/PURGE'] : []), '_?=' + item.install])).code, 0);
  assert.equal(fs.existsSync(item.install), false); assert.equal(fs.existsSync(item.cache), false); assert.equal(fs.existsSync(item.data), !purge); assert.equal(fs.existsSync(item.pending), false);
});
for (const hook of ['customUnInstallCheck', 'customUnInstallCheckCurrentUser']) await check(hook + '：等旧清理结束再写新程序与快捷方式', async () => {
  const item = fixture(hook, current, 'upgrade', hook); fs.writeFileSync(item.pending, 'fixture: pending cleanup, never executed');
  // 模拟旧清理进程的生命周期：Node 原生文件操作，已验证目标始终位于本测试目录。
  const worker = spawn(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs';import path from 'node:path';const [root,dir,pending]=process.argv.slice(1);if(!path.resolve(dir).startsWith(path.resolve(root)+path.sep)||!path.resolve(pending).startsWith(path.resolve(root)+path.sep))throw Error('unsafe path');setTimeout(()=>{fs.rmSync(dir,{recursive:true,force:true});fs.unlinkSync(pending)},700);`, scratch, bounded(item.install), bounded(item.pending)], { windowsHide: true, stdio: 'ignore' });
  const workerDone = new Promise(resolve => worker.once('exit', resolve));
  assert.equal((await run(item.setup, ['/S'])).code, 0); assert.equal(await workerDone, 0);
  assert.equal(fs.readFileSync(item.exe, 'utf8'), 'new-version'); assert.ok(fs.existsSync(item.link));
  const linkSource = `$ProgressPreference='SilentlyContinue';$link=(New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(item.link)});[Console]::Write([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($link.TargetPath)))`;
  const encodedTarget = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(linkSource, 'utf16le').toString('base64')], { windowsHide: true, encoding: 'utf8' }).trim();
  const target = Buffer.from(encodedTarget, 'base64').toString('utf16le');
  assert.ok(fs.existsSync(target), '实际 .lnk 目标存在'); assert.equal(path.resolve(target).toLowerCase(), path.resolve(item.exe).toLowerCase());
});
await check('旧卸载失败时中止，不覆盖旧程序', async () => {
  const item = fixture('uninstall-failed', current, 'upgrade', 'customUnInstallCheck', 5);
  assert.equal((await run(item.setup, ['/S'])).code, 2); assert.equal(fs.readFileSync(item.exe, 'utf8'), 'old-version'); assert.equal(fs.existsSync(item.link), false);
});
await check('旧清理一直不结束时安全超时，不写入新程序', async () => {
  const item = fixture('cleanup-timeout', current, 'upgrade'); fs.writeFileSync(item.pending, 'fixture never executed');
  assert.equal((await run(item.setup, ['/S'])).code, 2); assert.equal(fs.readFileSync(item.exe, 'utf8'), 'old-version'); assert.equal(fs.existsSync(item.link), false);
});
for (const [label, args, keepData] of [
  ['勾选清空后数据目录被删除，程序照常更新', ['/S', '/PURGE'], false],
  ['不勾选时保留数据与设置', ['/S'], true],
  ['自动更新（--updated）即使带 /PURGE 也不清空数据', ['/S', '--updated', '/PURGE'], true],
]) await check('安装侧：' + label, async () => {
  const item = fixture('install-' + (keepData ? 'keep' : 'purge') + '-' + args.length, current, 'install');
  assert.equal((await run(item.setup, args)).code, 0, '安装应成功');
  assert.equal(fs.readFileSync(item.exe, 'utf8'), 'new-version');
  assert.equal(fs.existsSync(path.join(item.data, 'keep.txt')), keepData, keepData ? '数据必须保留' : '数据应被清空');
  // 清空数据不影响程序本身与卸载器
  assert.ok(fs.existsSync(item.install));
});
await check('安装页能编进真实页序（勾选框代码本身可通过编译）', () => {
  const item = fixture('install-ui', current, 'install-ui');
  assert.ok(fs.existsSync(item.setup));
});
console.log(`安装器：${checks} 项通过；仅使用隔离目录 ${scratch}`);
