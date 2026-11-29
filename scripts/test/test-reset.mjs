// 重置清单与删除动作：只碰清单内的路径，删不掉的如实回报。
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
const userData = path.join(root, 'userdata');
const dbFile = path.join(root, 'data', 'starmix.db');
const mediaDir = path.join(root, 'data', 'media');
const updaterCache = path.join(root, 'updater-cache');

function seed() {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(userData, { recursive: true });
  mkdirSync(path.dirname(dbFile), { recursive: true });
  mkdirSync(mediaDir, { recursive: true });
  mkdirSync(updaterCache, { recursive: true });

  writeFileSync(path.join(userData, 'config.json'), '{"version":2}');
  writeFileSync(path.join(userData, 'secrets.json'), '{"items":{}}');
  writeFileSync(path.join(userData, 'keep-me.txt'), '清单外的东西不该被动');
  mkdirSync(path.join(userData, 'skills'), { recursive: true });
  writeFileSync(path.join(userData, 'skills', 'custom.json'), '{}');
  mkdirSync(path.join(userData, 'comfy-workflows'), { recursive: true });
  writeFileSync(path.join(userData, 'comfy-workflows', 'w.json'), '{}');
  mkdirSync(path.join(userData, 'prompts'), { recursive: true });
  writeFileSync(path.join(userData, 'prompts', 'p.md'), 'x');

  writeFileSync(dbFile, 'db');
  writeFileSync(`${dbFile}-wal`, 'wal');
  writeFileSync(`${dbFile}-shm`, 'shm');
  writeFileSync(path.join(mediaDir, 'video.mp4'), 'v');
  writeFileSync(path.join(updaterCache, 'setup.exe'), 'e');
}

const options = () => ({
  roots: [userData, path.dirname(dbFile), mediaDir, updaterCache],
  recreate: [path.dirname(dbFile), mediaDir],
});

seed();
const targets = planReset({ userData, dbFile, mediaDir, updaterCache });

check('清单覆盖数据库、素材、配置、密钥、技能、工作流、缓存', () => {
  const labels = new Set(targets.map((item) => item.label));
  for (const label of ['数据库', '素材与视频', '配置文件', '密钥文件', '技能覆盖', '导入的工作流', '更新缓存']) {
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

check('清单外的东西原样保留', () => {
  const keep = path.join(userData, 'keep-me.txt');
  assert(existsSync(keep), '清单外的文件被误删了');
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
  assert(!insideRoot(path.join(root, 'data2'), path.join(root, 'data')), '同前缀的兄弟目录不算');
});

check('确认词与界面一致', () => {
  eq(RESET_WORD, '重置', '确认词改了就要同步改设置页');
});

rmSync(root, { recursive: true, force: true });

const total = pass + failures.length;
console.log(`\n${pass} 项通过，${failures.length} 项失败（共 ${total} 项）`);
if (failures.length) process.exitCode = 1;
