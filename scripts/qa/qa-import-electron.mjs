// 完整导入界面 + 实际文件读取 + preload / IPC / SQLite；所有写入均位于 .tmp。
// 用法：先 npm run build，再 npm run test:import-electron -- [20集Markdown文件路径]。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';
import { assembleScript } from '../../src/features/script/main/novel.mjs';

const root = process.cwd();
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'import-electron-'));
const fixture = path.join(scratch, '20集剧本.md');
if (!process.argv[2]) writeFileSync(fixture, '# 示例剧本书名不应增加一集\n\n' + Array.from({ length: 20 }, (_, i) => `# 第${i + 1}集\n\n${i + 1}\\-1 场：教室 \\- 内 \\- 日\n\n人：主角\n\n△ 主角完成第${i + 1}集独立的动作。\n\n主角：“这一集的台词。”`).join('\n\n'), 'utf8');
const source = process.argv[2] ? path.resolve(process.argv[2]) : fixture;
const originalBytes = readFileSync(source);
const sourceHash = createHash('sha256').update(originalBytes).digest('hex');
const text = originalBytes.toString('utf8');
const normalized = text.replace(/\r\n?/g, '\n');
// 测试预期直接来自独立扫描的明确分集标记，不用待测解析器计算预期数。
const headings = [...normalized.matchAll(/^#{1,6}[ \t]+(第[0-9０-９零〇一二三四五六七八九十百千万两 \t]+集[^\n]*)$/gm)];
assert.equal(headings.length, 20, '本工作流夹具必须含20个明确分集标题');
// 自检不使用真实模型：按夹具实际行号给出章节格式
const chapterFormat = {
  template: '第{n}集',
  firstChapterLine: normalized.slice(0, headings[0].index).split('\n').length,
  extraHeadings: [],
};
const chapters = headings.map((match, i) => ({ seq: i + 1, title: match[1].trim(), content: normalized.slice(match.index + match[0].length, headings[i + 1]?.index ?? normalized.length).trim() }));
const projectId = 'prj_import_qa';
const dbPath = path.join(scratch, 'test.db');
const initial = openDatabase(dbPath); applyMigrations(initial);
initial.prepare('INSERT INTO projects (id,name,created_at,updated_at) VALUES (?,?,?,?)').run(projectId, '章节切分验证', Date.now(), Date.now());
initial.close();

async function inspectImport(win, options) {
  const fs = require('node:fs');
  const assert = require('node:assert/strict');
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const js = async code => { try { return await win.webContents.executeJavaScript(code, true); } catch (error) { throw Error(code.slice(0, 160) + ': ' + error.message); } };
  const until = async expression => {
    for (let i = 0; i < 120; i++) { if (await js(expression)) return; await delay(40); }
    throw Error('等待界面超时：' + expression);
  };
  const click = async label => {
    await js(`(() => {const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===${JSON.stringify(label)});if(!button||button.disabled)throw Error('按钮不可用');button.click()})()`);
    await delay(60);
  };
  const groupSize = async (size, episodes) => {
    await js(`(() => {const select=document.querySelector('.sheet__settings select');select.value=${JSON.stringify(String(size))};select.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('.chapters__head').innerText.includes('预计切成 ${episodes} 集')`);
    await delay(150);
  };
  const shot = async name => {
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    fs.writeFileSync(require('node:path').join(options.scratch, name), (await win.webContents.capturePage()).toPNG());
  };
  // 首页不再自动选项目：先点自检项目卡，空项目会自动打开导入浮层
  await until('Boolean(document.querySelector(".projcard"))');
  const entered = await js(`(() => {
    const card = [...document.querySelectorAll('.projcard')].find((el) => el.textContent.includes('章节切分验证'));
    if (!card) return false;
    card.click();
    return true;
  })()`);
  assert.equal(entered, true, '自检项目卡片应存在');
  await until('Boolean(document.querySelector(".sheet__text"))');
  assert.equal((await js('window.starmix.getAppInfo()')).appVersion, options.version, '应用信息显示发行号');
  assert.equal((await js('window.starmix.updateState()')).currentVersion, options.version, '更新页显示发行号');
  await click('选择 txt / md 文件');
  await until('document.querySelector(".sheet__text").value.length > 0');
  assert.equal(await js('document.querySelector(".sheet__text").value'), options.text, '实际文件读取未改变原文');
  await click('解析文本');
  await until('document.querySelectorAll(".chapter").length===20');
  await until('Boolean(document.querySelector(".chapters__summary"))');
  const titles = await js('[...document.querySelectorAll(".chapter__title")].map(item=>item.textContent)');
  assert.deepEqual(titles, options.titles);
  await shot('parsed-20.png');
  await groupSize(2, 10);
  const before = await js(`window.starmix.listEpisodes(${JSON.stringify(options.projectId)})`);
  assert.equal(before.length, 0, '仅预览不落库');
  await shot('changes-10.png');
  await groupSize(1, 20);
  assert.equal(await js('document.querySelector(".chapters__summary").innerText.includes("新增 20")'), true);
  await shot('changes-20.png');
  await click('确认导入');
  await until('!document.querySelector(".sheet__text")');
  const episodes = await js(`window.starmix.listEpisodes(${JSON.stringify(options.projectId)})`);
  assert.equal(episodes.length, 20);
  console.log('[qa] 实际文件读取、识别20集、每集2章预计10集、每集1章预计20集及确认后真实IPC落库均通过');
}
const bootstrap = path.join(scratch, 'bootstrap.cjs');
const metadata = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({ name: 'starmix', version: metadata.version, main: 'bootstrap.cjs' }));
const options = { scratch, text, titles: chapters.map(chapter => chapter.title), projectId, version: metadata.releaseVersion ?? metadata.version };
writeFileSync(bootstrap, `const{app,BrowserWindow,dialog}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});
BrowserWindow.prototype.show=function(){};
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(source)}]});
dialog.showErrorBox=(title,message)=>{console.error(title,message);app.exit(1)};
app.on('browser-window-created',(_event,win)=>{win.webContents.setBackgroundThrottling(false);win.webContents.once('did-finish-load',()=>{(${inspectImport.toString()})(win,${JSON.stringify(options)}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)})})});
require(${JSON.stringify(path.join(root, 'out/main/index.js'))});`);
const env = { ...process.env, STARMIX_DB: dbPath, STARMIX_CONFIG_DIR: path.join(scratch, 'config'), STARMIX_MEDIA_DIR: path.join(scratch, 'media'), STARMIX_QA_CHAPTER_FORMAT: JSON.stringify(chapterFormat) };
delete env.ELECTRON_RUN_AS_NODE; delete env.STARMIX_QA; delete env.STARMIX_SHOT;
const child = spawn(electron, [scratch], { env, stdio: 'inherit', windowsHide: true });
let timedOut = false;
const timer = setTimeout(() => { timedOut = true; child.kill(); }, 45000);
try {
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
  assert.equal(timedOut, false, '导入界面检查超时');
  assert.equal(code, 0, '导入界面检查失败');
} finally { clearTimeout(timer); }
const verified = openDatabase(dbPath);
try {
  const document = verified.prepare('SELECT id,raw_text FROM source_documents WHERE project_id=?').get(projectId);
  assert.equal(document.raw_text, text, '完整源文件含书名和格式逐字保存');
  const stored = verified.prepare('SELECT seq,title,content FROM chapters WHERE document_id=? ORDER BY seq').all(document.id).map(row => ({ ...row }));
  assert.deepEqual(stored, chapters, '20章正文与原始分集边界逐字相同');
  const episodes = verified.prepare('SELECT seq,chapter_from,chapter_to,script_text FROM episodes WHERE project_id=? ORDER BY seq').all(projectId);
  for (const [i, episode] of episodes.entries()) {
    assert.equal(episode.seq, i + 1);
    assert.equal(episode.chapter_from, i + 1);
    assert.equal(episode.chapter_to, i + 1);
    assert.equal(episode.script_text, assembleScript([chapters[i]]), '单集剧本保留完整正文且不串集');
  }
  assert.equal(verified.prepare('SELECT COUNT(*) n FROM import_batches WHERE project_id=?').get(projectId).n, 1);
  assert.deepEqual(verified.prepare('PRAGMA foreign_key_check').all(), []);
} finally { verified.close(); }
assert.equal(createHash('sha256').update(readFileSync(source)).digest('hex'), sourceHash, '用户源文件未改动');
console.log('数据库核对通过：20章、20集，逐章正文及原始文档完整保留，源文件未修改。隔离产物：' + scratch);
