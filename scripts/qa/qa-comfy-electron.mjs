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
const fixture = path.join(scratch, '已下载的视频工作流.json');
writeFileSync(fixture, JSON.stringify({ nodes: [
  { id: 1, type: 'CLIPTextEncode', inputs: [{ name: 'text', widget: { name: 'text' } }], widgets_values: ['original'] },
  { id: 2, type: 'SaveVideo', inputs: [{ name: 'filename_prefix', widget: { name: 'filename_prefix' } }], widgets_values: ['video'] },
], links: [] }));
const requested = [];
const server = createServer((req, res) => {
  requested.push(req.url);
  res.writeHead(200, { 'content-type': 'application/json' });
  if (req.url === '/system_stats') res.end(JSON.stringify({ system: { comfyui_version: 'local-ui-qa' }, devices: [] }));
  else if (req.url === '/object_info') res.end(JSON.stringify({
    CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }] } } },
    SaveVideo: { input: { required: { filename_prefix: ['STRING', {}] } } },
  }));
  else { res.end('{}'); }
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
  await until('Boolean(document.querySelector(".settings__pane"))');
  assert.equal((await js('window.starmix.getAppInfo()')).appVersion, options.version, '应用展示发行号');
  assert.equal((await js('window.starmix.updateState()')).currentVersion, options.version, '更新页展示发行号');
  await click('添加服务'); await click('视频'); await click('本地 ComfyUI');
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
  await click('导入工作流 JSON');
  await until('Boolean(document.querySelector(".overlay [role=status]"))');
  const selectedWorkflow = await js('document.querySelector("[aria-label=\\"ComfyUI 工作流\\"]").value');
  assert.ok(selectedWorkflow.startsWith('import_'));
  assert.equal(await js('document.querySelector(".overlay [role=status]").textContent.includes("已导入并选择")'), true);
  const workflow = (await js('window.starmix.listComfyWorkflows()')).find(item => item.id === selectedWorkflow);
  assert.equal(workflow.kind, 'video'); assert.equal(workflow.nodeCount, 2);
  await click('保存'); await until('!document.querySelector(".overlay")');
  await until('document.querySelectorAll(".provider").length===1');
  assert.equal(await js('document.querySelector(".provider__key").textContent.trim()'), 'HTTP 直连');
  await click('测试连接'); await until('Boolean(document.querySelector(".testresult--ok"))');
  assert.match(await js('document.querySelector(".testresult--ok").textContent'), /local-ui-qa/);
  await shot('http-connection-ok.png');
  const config = await js('window.starmix.getConfig()');
  const provider = config.providers.find(item => item.name === '本机 ComfyUI');
  assert.equal(provider.params.comfySshHost, options.base); assert.equal(provider.params.comfyWorkflowId, selectedWorkflow); assert.equal(provider.hasKey, false);
  // 重载后从磁盘还原同一个服务与已导入工作流。
  await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload(); });
  await until('document.querySelectorAll(".provider").length===1');
  await click('编辑');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 连接方式\\"]").value'), 'http');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").value'), options.base);
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 工作流\\"]").value'), selectedWorkflow);
  // 最小窗口大小仍可操作：内容在对话框内滚动，底部按钮可见。
  win.setSize(1040, 700); await delay(120);
  await js('document.querySelector("[aria-label=\\"ComfyUI 地址\\"]").scrollIntoView({block:"center"})');
  await shot('http-min-window.png');
  assert.equal(await js('document.documentElement.scrollWidth<=document.documentElement.clientWidth'), true);
  assert.equal(await js('document.querySelector(".dialog__foot").getBoundingClientRect().bottom<=innerHeight'), true);
  await set('[aria-label="ComfyUI 连接方式"]', 'ssh', true);
  await set('[aria-label="ComfyUI SSH 地址"]', 'user@host:2222');
  await click('保存'); await until('!document.querySelector(".overlay")');
  assert.equal(await js('document.querySelector(".provider__key").textContent.trim()'), 'SSH 隧道');
  await click('编辑');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI 连接方式\\"]").value'), 'ssh');
  assert.equal(await js('document.querySelector("[aria-label=\\"ComfyUI SSH 地址\\"]").value'), 'user@host:2222');
  await set('[aria-label="ComfyUI 连接方式"]', 'http', true);
  await set('[aria-label="ComfyUI 地址"]', options.base);
  await click('保存'); await until('!document.querySelector(".overlay")');
  await click('工作流');
  await until('Boolean(document.querySelector("[aria-label=\\"导入时连接的 ComfyUI\\"]"))');
  assert.equal(await js('document.querySelector("[aria-label=\\"导入时连接的 ComfyUI\\"]").value'), provider.id);
  await click('导入工作流'); await until('Boolean(document.querySelector(".wfpane .toast"))');
  assert.equal(await js('Boolean(document.querySelector(".wfpane .alert"))'), false);
  await shot('workflow-service-selection.png');
  console.log('[qa] HTTP 默认地址、双模式切换、UI workflow 真实 IPC 导入、自动选择、保存重载、连接测试、旧 SSH 还原、最小窗口与工作流连接选择均通过');
}
const metadata = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({ name: 'starmix', version: metadata.version, main: 'bootstrap.cjs' }));
writeFileSync(path.join(scratch, 'bootstrap.cjs'), `const{app,BrowserWindow,dialog}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});
BrowserWindow.prototype.show=function(){};
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(fixture)}]});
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
  assert.ok(requested.includes('/system_stats')); assert.ok(requested.filter(url => url === '/object_info').length >= 2);
  console.log('ComfyUI Electron 流程通过。隔离产物：' + scratch);
} finally { await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }); }
