// 重置清单与删除动作：只碰数据根内的清单，删不掉的如实回报。
// 用法：node scripts/test/test-reset.mjs

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyPlan, insideRoot, planReset, RESET_WORD } from '../../src/platform/core/reset-plan.mjs';

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
};
const eq = (actual, expected, message) => {
  if (actual !== expected) throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};
const assert = (value, message) => {
  if (!value) throw new Error(message);
};

const root = mkdtempSync(path.join(os.tmpdir(), 'starmix-reset-'));
const dataRoot = path.join(root, 'data');
const dbFile = path.join(dataRoot, 'db', 'starmix.db');
const mediaDir = path.join(dataRoot, 'media');
const updaterCache = path.join(root, 'updater-cache');

function seed() {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.join(dataRoot, 'config'), { recursive: true });
  mkdirSync(path.dirname(dbFile), { recursive: true });
  mkdirSync(mediaDir, { recursive: true });
  mkdirSync(updaterCache, { recursive: true });

  writeFileSync(path.join(dataRoot, 'config', 'config.json'), '{"version":2}');
  writeFileSync(path.join(dataRoot, 'config', 'secrets.json'), '{"items":{}}');
  writeFileSync(path.join(root, 'keep-me.txt'), '清单外的东西不该被动');
  mkdirSync(path.join(dataRoot, 'skills'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'skills', 'custom.json'), '{}');
  mkdirSync(path.join(dataRoot, 'comfy-workflows'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'comfy-workflows', 'w.json'), '{}');
  mkdirSync(path.join(dataRoot, 'prompts'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'prompts', 'p.md'), 'x');
  mkdirSync(path.join(dataRoot, 'backups', 'pre-restore-1'), { recursive: true });
  writeFileSync(path.join(dataRoot, 'backups', 'pre-restore-1', 'starmix.db'), 'old');

  writeFileSync(dbFile, 'db');
  writeFileSync(`${dbFile}-wal`, 'wal');
  writeFileSync(`${dbFile}-shm`, 'shm');
  writeFileSync(path.join(mediaDir, 'video.mp4'), 'v');
  writeFileSync(path.join(updaterCache, 'setup.exe'), 'e');
}

const options = () => ({
  roots: [dataRoot, updaterCache],
  recreate: [path.dirname(dbFile), mediaDir],
});

seed();
const targets = planReset({ dataRoot, dbFile, mediaDir, updaterCache });

check('清单覆盖数据库、素材、配置、密钥、技能、工作流、提示词、恢复副本、缓存', () => {
  const labels = new Set(targets.map((item) => item.label));
  for (const label of ['数据库', '素材与视频', '配置文件', '密钥文件', '技能覆盖', '导入的工作流', '提示词目录', '恢复前副本', '更新缓存']) {
    assert(labels.has(label), `清单里缺「${label}」`);
  }
  assert(targets.some((item) => item.path.endsWith('starmix.db-wal')), '数据库日志要一起删');
});

check('删完清单内的东西都不在了', () => {
  const report = applyPlan(targets, options());
  eq(report.failed.length, 0, '不应有失败项');
  for (const item of targets) {
    // 素材目录是删完就要重建的空目录，由下一条用例单独断言
    if (item.path === mediaDir) continue;
    assert(!existsSync(item.path), `没删掉：${item.label} ${item.path}`);
  }
});

check('数据根外的东西原样保留', () => {
  const keep = path.join(root, 'keep-me.txt');
  assert(existsSync(keep), '数据根外的文件被误删了');
  eq(readFileSync(keep, 'utf8'), '清单外的东西不该被动', '内容被改了');
});

check('删完把数据库目录与素材目录重建为空', () => {
  assert(existsSync(path.dirname(dbFile)), '数据库目录没重建');
  assert(existsSync(mediaDir), '素材目录没重建');
  eq(readdirSync(mediaDir).length, 0, '重建后的素材目录应该是空的');
});

check('再跑一次是幂等的（全部跳过，不报错）', () => {
  const report = applyPlan(targets, options());
  // 第二次唯一可能被删掉的是上一步重建出来的空素材目录
  assert(report.removed.every((label) => label === '素材与视频'), `第二次删了不该删的：${report.removed.join('、')}`);
  eq(report.failed.length, 0, '第二次不该报失败');
  eq(report.skipped + report.removed.length, targets.length, '每一项要么跳过、要么是重建出来的空目录');
});

check('越界路径被拒绝，文件保持不动', () => {
  const outside = path.join(root, 'outside.txt');
  writeFileSync(outside, '不该被删');
  const report = applyPlan([{ label: '越界', path: outside, kind: 'file' }], options());
  eq(report.failed.length, 1, '越界项应记为失败');
  assert(/不在允许清理的目录内/.test(report.failed[0].reason), '失败原因要说明越界');
  assert(existsSync(outside), '越界文件被删掉了');
});

check('insideRoot：自身算在内，兄弟目录不算', () => {
  assert(insideRoot(mediaDir, mediaDir), 'root 自身应算在内');
  assert(insideRoot(path.join(mediaDir, 'a/b.png'), mediaDir), '子路径应算在内');
  assert(!insideRoot(path.join(root, 'data2'), dataRoot), '同前缀的兄弟目录不算');
});

check('确认词与界面一致', () => {
  eq(RESET_WORD, '重置', '确认词改了就要同步改设置页');
});

rmSync(root, { recursive: true, force: true });

const total = pass + failures.length;
console.log(`\n${pass} 项通过，${failures.length} 项失败（共 ${total} 项）`);
if (failures.length) process.exitCode = 1;
