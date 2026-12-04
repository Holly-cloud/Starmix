// 画布首页自检：真实 Electron + preload + IPC，验证首页渲染、分类与点卡片进画布。
// 画布文档存在画布窗口自己的 IndexedDB，所以必须给独立 user-data-dir，
// 否则已开的实例占住同一份库，画布会报「无法创建画布项目」。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import electron from 'electron';
import { openDatabase, applyMigrations } from '../../db/migrate.mjs';
import { seedDemo } from '../../db/seed.mjs';

const root = process.cwd();
const tmpRoot = path.join(root, '.tmp');
mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'canvas-home-electron-'));
const dbPath = path.join(scratch, 'test.db');
const db = openDatabase(dbPath);
applyMigrations(db);
seedDemo(db);
// 首页要有两类落点：一集一套分镜，供「集绑定画布」这一栏有条目。
const episode = db.prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get();
assert.ok(episode, '演示数据里应有集');
const now = Date.now();
// 演示数据可能已经带这一档的套；没有才补一条，避免撞唯一键。
const hasSet = db.prepare('SELECT 1 FROM segment_sets WHERE episode_id = ? AND duration_target = 30').get(episode.id);
if (!hasSet) {
  db.prepare(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, is_active, created_at)
     VALUES (?, ?, 30, 1, '第 1 套', 1, ?)`,
  ).run(`set_qa_${now}`, episode.id, now);
}
db.close();

const bootstrap = path.join(scratch, 'bootstrap.cjs');
writeFileSync(
  bootstrap,
  `const{app,dialog}=require('electron');app.setPath('userData',${JSON.stringify(path.join(scratch, 'profile'))});dialog.showErrorBox=(title,message)=>{console.error(title,message);app.exit(1)};require(${JSON.stringify(path.join(root, 'out/main/index.js'))});`,
);

const env = {
  ...process.env,
  STARMIX_DB: dbPath,
  STARMIX_CONFIG_DIR: path.join(scratch, 'config'),
  STARMIX_MEDIA_DIR: path.join(scratch, 'media'),
  STARMIX_QA: 'ai-canvas',
  STARMIX_AI_CANVAS_HOME: '1',
  STARMIX_QA_ARTIFACT_DIR: path.join(scratch, 'screenshots'),
  // 自检流程挂在 did-finish-load 上，没有这个变量就不会跑。
  STARMIX_SHOT: path.join(scratch, 'final.png'),
};
delete env.ELECTRON_RUN_AS_NODE;

// 首页两种模式各跑一遍：一般首页与集绑定画布入口。
const flows = [
  { name: 'home', extra: {} },
  { name: 'home-episode', extra: { STARMIX_AI_CANVAS_HOME_EPISODE: '1', STARMIX_AI_CANVAS_HOME: '' } },
];

for (const flow of flows) {
  const child = spawn(electron, [bootstrap], {
    env: { ...env, ...flow.extra },
    stdio: 'inherit',
    windowsHide: true,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 90_000);
  let code;
  try {
    code = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', resolve);
    });
  } finally {
    clearTimeout(timer);
  }
  assert.equal(timedOut, false, flow.name + ' Electron 自检超时');
  assert.equal(code, 0, flow.name + ' Electron 自检失败');
}
console.log('画布首页自检通过；隔离产物：' + scratch);
