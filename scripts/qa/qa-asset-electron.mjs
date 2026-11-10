// 完整 Electron + preload + IPC。图像服务仅监听本机，数据全部隔离在 .tmp。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';
import { seedDemo } from '../../db/seed.mjs';
const root = process.cwd();
const tmpRoot = path.join(root, '.tmp'); mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'asset-style-electron-'));
const dbPath = path.join(scratch, 'test.db');
const db = openDatabase(dbPath); applyMigrations(db); seedDemo(db); db.close();
const bootstrap = path.join(scratch, 'bootstrap.cjs');
writeFileSync(bootstrap, `const{app,BrowserWindow,dialog}=require('electron');app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});BrowserWindow.prototype.show=function(){};dialog.showErrorBox=(title,message)=>{console.error(title,message);app.exit(1)};require(${JSON.stringify(path.join(root, 'out/main/index.js'))});`);
const env = { ...process.env, STARMIX_DB: dbPath, STARMIX_CONFIG_DIR: path.join(scratch, 'config'), STARMIX_MEDIA_DIR: path.join(scratch, 'media'), STARMIX_QA: 'asset-gen', STARMIX_QA_ARTIFACT_DIR: path.join(scratch, 'screenshots'), STARMIX_SHOT: path.join(scratch, 'final.png') };
delete env.ELECTRON_RUN_AS_NODE;
for (const flow of ['asset-gen', 'prompt-regen']) {
  const child = spawn(electron, [bootstrap], { env: { ...env, STARMIX_QA: flow, STARMIX_PROMPT_VERSION: 'av_lin_shen_01', STARMIX_SHOT: path.join(scratch, flow + '.png') }, stdio: 'inherit', windowsHide: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, 55000);
  let code;
  try { code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); }); }
  finally { clearTimeout(timer); }
  assert.equal(timedOut, false, flow + ' Electron 自检超时');
  assert.equal(code, 0, flow + ' Electron 自检失败');
}
const verified = openDatabase(dbPath);
try {
  const job = verified.prepare("SELECT id,input_json,status FROM jobs WHERE kind='image_gen' ORDER BY created_at DESC LIMIT 1").get();
  assert.equal(job.status, 'succeeded');
  const input = JSON.parse(job.input_json);
  assert.equal(input.style.medium, 'ink');
  assert.ok(input.prompt.includes('宣纸肌理'));
  assert.ok(input.previewFingerprint);
  assert.equal(verified.prepare('SELECT asset_style_hash FROM asset_images WHERE job_id=?').get(job.id).asset_style_hash, input.styleHash);
  assert.ok(verified.prepare("SELECT gen_prompt FROM asset_versions WHERE id='av_lin_shen_01'").get().gen_prompt.includes('【已记录的资产细节】'));
  assert.deepEqual(verified.prepare('PRAGMA foreign_key_check').all(), []);
} finally { verified.close(); }
console.log('真实Electron全局风格、细节草稿应用保存、预览与确认生成验证通过；隔离产物：' + scratch);
