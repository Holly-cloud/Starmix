// 真实 Electron + preload / IPC；临时 HTTP 服务、配置和数据库，不访问用户数据。
// 先 npm run build，再 npm run test:comfy-electron。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import electron from 'electron';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';

const root = process.cwd();
mkdirSync(path.join(root, '.tmp'), { recursive: true });
const scratch = mkdtempSync(path.join(root, '.tmp', 'comfy-electron-'));
const dbPath = path.join(scratch, 'test.db');
const initial = openDatabase(dbPath); applyMigrations(initial);
initial.prepare('INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)').run('prj_comfy_qa', 'ComfyUI 连接验证', Date.now(), Date.now()); initial.close();
const requested = [];
const server = createServer((req, res) => {
  requested.push(req.url);
  res.writeHead(200, { 'content-type': 'application/json' });
  if (req.url === '/system_stats') res.end(JSON.stringify({ system: { comfyui_version: 'local-ui-qa' }, devices: [] }));
  else res.end('{}');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;

async function inspectComfy(win, options) {
  const assert = require('node:assert/strict');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code, true); }
    catch (error) { throw Error(code.slice(0, 160) + ': ' + error.message); }
  };
  const until = async expression => {
    for (let i = 0; i < 160; i++) { if (await js(expression)) return; await delay(40); }
    throw Error('等待界面超时：' + expression);
  };
  const click = async (text, scope = 'document') => {
    await js(`(() => {const root=${scope};const button=[...root.querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(text)});if(!button||button.disabled)throw Error('按钮不可用');button.click()})()`);
    await delay(65);
  };
  const set = async (selector, value, select = false) => {
    await js(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('找不到输入框');${select ? '' : 'Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,' + JSON.stringify(value) + ');'}${select ? 'el.value=' + JSON.stringify(value) + ';' : ''}el.dispatchEvent(new Event(${JSON.stringify(select ? 'change' : 'input')},{bubbles:true}))})()`);
    await delay(60);
  };
  const shot = async name => {
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    require('node:fs').writeFileSync(require('node:path').join(options.scratch, name), (await win.webContents.capturePage()).toPNG());
  };
  // 设置是「首页卡片 + 子页」，先点进「模型服务」再操作
  await until('Boolean(document.querySelector(".settings__home"))');
  await js('[...document.querySelectorAll(".homecard")].find(el=>el.textContent.includes("模型服务")).click()');
  await until('Boolean(document.querySelector(".settings__pane"))');
  assert.equal((await js('window.starmix.getAppInfo()')).appVersion, options.version, '应用展示发行号');
  assert.equal((await js('window.starmix.updateState()')).currentVersion, options.version, '更新页展示发行号');
  // 设置页现在是卡片 + 子页：「模型服务」里按类型分组，视频组自带「+ 添加」
  await js(`(() => {
    const group = [...document.querySelectorAll('.providergroup')].find((el) => el.textContent.includes('视频模型'));
    if (!group) throw Error('没有视频模型分组');
    const button = [...group.querySelectorAll('button')].find((el) => el.textContent.trim() === '+ 添加');
    if (!button) throw Error('视频组没有添加入口');
    button.click();
  })()`);
  await delay(120);
  await click('本地 ComfyUI');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 连接方式\\"]").value'), 'http');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").value'), 'http://127.0.0.1:8188');
  assert.equal(await js('Boolean(document.querySelector(".overlay input[type=password]"))'), false);
  await set('.overlay .formgrid input', '本机 ComfyUI');
  await set('[aria-label="ComfyUI 连接方式"]', 'ssh', true);
  await set('[aria-label="ComfyUI SSH 地址"]', 'user@host:2222');
  await set('[aria-label="ComfyUI 连接方式"]', 'http', true);
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").value'), 'http://127.0.0.1:8188');
  await set('[aria-label="ComfyUI 地址"]', options.base + '/');
  await shot('http-local-setup.png');
  await click('保存', 'document.querySelector(".dialog")'); await until('!document.querySelector(".overlay")');
  for (let i = 0; i < 160; i++) {
    if ((await js('document.querySelectorAll(".provider").length')) === 1) break;
    if (i === 159) {
      console.error('[qa] 保存后状态：', await js('JSON.stringify({ providers: document.querySelectorAll(".provider").length, alert: document.querySelector(".alert")?.textContent ?? "", pane: Boolean(document.querySelector(".settings__pane")) })'));
      throw Error('保存后没有出现服务卡片');
    }
    await delay(40);
  }
  assert.equal(await js('document.querySelector(".provider__key").textContent.trim()'), 'HTTP 直连');
  await click('测试连接'); await until('Boolean(document.querySelector(".testresult--ok"))');
  assert.match(await js('document.querySelector(".testresult--ok").textContent'), /local-ui-qa/);
  await shot('http-connection-ok.png');
  const config = await js('window.starmix.getConfig()');
  const provider = config.providers.find(item => item.name === '本机 ComfyUI');
  assert.equal(provider.params.comfySshHost, options.base); assert.equal(provider.hasKey, false);
  // 重载后从磁盘还原同一个服务。页面回到设置首页，得再进一次「模型服务」
  await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload(); });
  await until('Boolean(document.querySelector(".settings__home"))');
  await js('[...document.querySelectorAll(".homecard")].find(el=>el.textContent.includes("模型服务")).click()');
  await until('document.querySelectorAll(".provider").length===1');
  await click('编辑');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 连接方式\\"]").value'), 'http');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").value'), options.base);
  // 最小窗口大小仍可操作：内容在对话框内滚动，底部按钮可见。
  win.setSize(1040, 700); await delay(120);
  await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").scrollIntoView({block:"center"})');
  await shot('http-min-window.png');
  assert.equal(await js('document.documentElement.scrollWidth<=document.documentElement.clientWidth'), true);
  assert.equal(await js('document.querySelector(".dialog__foot").getBoundingClientRect().bottom<=innerHeight'), true);
  await set('[aria-label="ComfyUI 连接方式"]', 'ssh', true);
  await set('[aria-label="ComfyUI SSH 地址"]', 'user@host:2222');
  await click('保存', 'document.querySelector(".dialog")'); await until('!document.querySelector(".overlay")');
  assert.equal(await js('document.querySelector(".provider__key").textContent.trim()'), 'SSH 隧道');
  await click('编辑');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 连接方式\\"]").value'), 'ssh');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI SSH 地址\\"]").value'), 'user@host:2222');
  await set('[aria-label="ComfyUI 连接方式"]', 'http', true);
  await set('[aria-label="ComfyUI 地址"]', options.base);
  await click('保存', 'document.querySelector(".dialog")'); await until('!document.querySelector(".overlay")');

  // 视频工作流页：只剩加速两项，改完真的写进配置。
  await click('← 设置');
  await until('Boolean(document.querySelector(".settings__home"))');
  await js('[...document.querySelectorAll(".homecard")].find(el=>el.textContent.includes("视频工作流")).click()');
  await until('Boolean(document.querySelector("[aria-label=\\"加速模式\\"]"))');
  assert.equal(await js('document.querySelector("[aria-label=\\"加速模式\\"]").value'), 'off');
  assert.equal(await js('document.querySelector("[aria-label=\\"加速步数\\"]").disabled'), true);
  await shot('video-workflow-off.png');
  await set('[aria-label="加速模式"]', 'on', true);
  await until('document.querySelector("[aria-label=\\"加速步数\\"]").disabled===false');
  assert.equal((await js('window.starmix.getConfig()')).comfy.turboMode, true);
  await js(`(() => {
    const el = document.querySelector('[aria-label="加速步数"]');
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '12');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  // React 的 state 更新是异步的：等它落到输入框再失焦，否则提交的是旧值。
  // 后台窗口里 el.blur() 不一定真触发 focusout，直接派发一个冒泡的 focusout 更稳。
  await delay(150);
  await js('document.querySelector(\'[aria-label="加速步数"]\').dispatchEvent(new FocusEvent(\'focusout\', { bubbles: true }))');
  for (let i = 0; i < 40; i++) {
    if ((await js('window.starmix.getConfig()')).comfy.turboSteps === 12) break;
    await delay(60);
  }
  const saved = await js('window.starmix.getConfig()');
  if (saved.comfy.turboSteps !== 12) {
    console.error('[qa] 加速步数没存上：', await js('JSON.stringify({ alert: document.querySelector(".alert")?.textContent ?? "", draft: document.querySelector(\'[aria-label="加速步数"]\').value })'), JSON.stringify(saved.comfy));
  }
  assert.equal(saved.comfy.turboMode, true);
  assert.equal(saved.comfy.turboSteps, 12);
  await shot('video-workflow-on.png');
  console.log('[qa] HTTP 默认地址、双模式切换、保存重载、连接测试、旧 SSH 还原、最小窗口与视频工作流加速设置均通过');
}
const metadata = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({ name: 'starmix', version: metadata.version, main: 'bootstrap.cjs' }));
writeFileSync(path.join(scratch, 'bootstrap.cjs'), `const{app,BrowserWindow,dialog}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});
BrowserWindow.prototype.show=function(){};
dialog.showErrorBox=(title,message)=>{console.error(title,message);app.exit(1)};
app.on('browser-window-created',(_event,win)=>{win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',()=>{(${inspectComfy.toString()})(win,${JSON.stringify({ scratch, base, version: metadata.releaseVersion ?? metadata.version })}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)})})});
require(${JSON.stringify(path.join(root, 'out/main/index.js'))});`);
const env = { ...process.env, STARMIX_DB: dbPath, STARMIX_CONFIG_DIR: path.join(scratch, 'config'), STARMIX_MEDIA_DIR: path.join(scratch, 'media'), STARMIX_VIEW: 'settings' };
delete env.ELECTRON_RUN_AS_NODE; delete env.STARMIX_QA; delete env.STARMIX_SHOT;
try {
  const child = spawn(electron, [scratch], { env, stdio: 'inherit', windowsHide: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, 45000);
  try {
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
    assert.equal(timedOut, false, 'ComfyUI 界面检查超时'); assert.equal(code, 0, 'ComfyUI 界面检查失败');
  } finally { clearTimeout(timer); }
  assert.ok(requested.includes('/system_stats'));
  console.log('ComfyUI Electron 流程通过。隔离产物：' + scratch);
} finally { await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }); }
