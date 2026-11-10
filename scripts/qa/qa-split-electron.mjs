// 完整 Electron + preload + IPC；模型为本地模拟，数据及截图均隔离在 .tmp。
// 先 npm run build，再 npm run test:split-electron。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';
import { seedDemo } from '../../db/seed.mjs';

const root = process.cwd();
const tempRoot = path.join(root, '.tmp');
mkdirSync(tempRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tempRoot, 'split-electron-'));
const dbPath = path.join(scratch, 'test.db');
const db = openDatabase(dbPath);
applyMigrations(db); seedDemo(db); db.close();
const bootstrap = path.join(scratch, 'bootstrap.cjs');
writeFileSync(bootstrap, `const {app,BrowserWindow,dialog}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});
BrowserWindow.prototype.show=function(){};
dialog.showErrorBox=(title,message)=>{console.error(title,message);app.exit(1)};
require(${JSON.stringify(path.join(root, 'out/main/index.js'))});`);
const env = { ...process.env, STARMIX_DB: dbPath, STARMIX_CONFIG_DIR: path.join(scratch, 'config'),
  STARMIX_MEDIA_DIR: path.join(scratch, 'media'), STARMIX_QA: 'shots-split-apply',
  STARMIX_QA_ARTIFACT_DIR: path.join(scratch, 'screenshots'), STARMIX_SHOT: path.join(scratch, 'final.png') };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [bootstrap], { env, stdio: 'inherit', windowsHide: true });
let timedOut = false;
const timer = setTimeout(() => { timedOut = true; child.kill(); }, 60000);
let code;
try { code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); }); }
finally { clearTimeout(timer); }
assert.equal(timedOut, false, 'Electron拆镜自检超时');
assert.equal(code, 0, 'Electron拆镜自检失败');
const verified = openDatabase(dbPath);
try {
  const job = verified.prepare("SELECT output_json FROM jobs WHERE kind='shot_split' ORDER BY created_at DESC LIMIT 1").get();
  const output = JSON.parse(job.output_json);
  assert.equal(output.applied, true, '任务必须实际标记已写入');
  assert.ok(output.total > 0);
  assert.equal(output.drafts.length, output.total);
  assert.ok(output.drafts.every(draft => ['passed', 'accepted'].includes(draft.review?.status)));
  assert.equal(verified.prepare('SELECT COUNT(*) AS n FROM segments WHERE semantic_review_id IS NOT NULL').get().n, output.total);
  assert.deepEqual(verified.prepare('PRAGMA foreign_key_check').all(), []);
} finally { verified.close(); }
console.log('完整Electron拆镜及审阅验证通过；隔离产物：' + scratch);
