#!/usr/bin/env node
/**
 * 版本号闸门。
 *
 * 用户立的规矩：**Starmix 的版本号变化必须由他批准。**
 * 所以 package.json 里的 version 只有在 version-approvals.json 里登记过，
 * 才算「可以存在」，也才允许发版。
 *
 * 为什么不用 git hook：hook 在 .git 里，clone 下来就没了，还能 --no-verify 跳过。
 * 放在脚本里，发版与测试两条路都得先过这一关。
 *
 * 用法：
 *   node scripts/tools/check-version.mjs            检查 package.json 当前的版本
 *   node scripts/tools/check-version.mjs 0.2.0      检查指定版本（用来验证闸门本身）
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { updateVersion } from '../../src/platform/updater/version.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * 返回 { ok, version, entry }。
 * entry 是批准记录（含日期与说明），没批准时为 null。
 */
export function checkVersion(version) {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const target = version ?? pkg.releaseVersion ?? pkg.version;
  const approvals = JSON.parse(readFileSync(path.join(ROOT, 'version-approvals.json'), 'utf8'));
  const entry = (approvals.approved ?? []).find((item) => item.version === target) ?? null;
  const matchesPackage = version != null || pkg.version === updateVersion(target);
  return { ok: Boolean(entry) && matchesPackage, version: target, entry };
}

/** 发版与测试共用的报错文案：说清楚下一步该做什么，而不是只说「失败」。 */
export function explain(version) {
  return [
    `版本号 ${version} 未获用户批准，不能使用。`,
    '',
    '规矩：Starmix 的版本号变化必须由用户明确批准（2026-11-04 立的）。',
    '批准之后，把版本号写进 version-approvals.json 的 approved 列表，再重新执行。',
  ].join('\n');
}

const invokedDirectly =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  // npm run 会塞一个孤立的 "--"，只认长得像版本号的那个参数
  const arg = process.argv.slice(2).find((item) => /^\d+\.\d+\.\d+/.test(item));
  const result = checkVersion(arg);
  if (!result.ok) {
    console.error(explain(result.version));
    process.exit(1);
  }
  console.log(`版本号 ${result.version} 已获批准（${result.entry.approvedAt}）`);
}
