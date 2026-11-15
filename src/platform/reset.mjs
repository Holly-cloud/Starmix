// 重置本机数据的清单与删除动作。纯 Node，不碰 Electron——
// 这样能用临时目录直接单测「删了哪些、没删哪些」，不必拉起整个应用。

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

/** 确认词：界面上要原样输入，挡住误点。主进程与界面共用这一个值 */
export const RESET_WORD = '重置';

/** target 是否在 root 之内（root 自身也算） */
export function insideRoot(target, root) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * 要清空的全部内容。
 *
 * 数据库的 -wal / -shm 必须一起删：只删主文件，重启后会读到上一次的日志，
 * 出现「库是空的但还报有数据」的怪状态。
 */
export function planReset({ userData, dbFile, mediaDir, updaterCache }) {
  return [
    { label: '数据库', path: dbFile, kind: 'file' },
    { label: '数据库日志', path: `${dbFile}-wal`, kind: 'file' },
    { label: '数据库日志', path: `${dbFile}-shm`, kind: 'file' },
    { label: '素材与视频', path: mediaDir, kind: 'dir' },
    { label: '配置文件', path: path.join(userData, 'config.json'), kind: 'file' },
    { label: '密钥文件', path: path.join(userData, 'secrets.json'), kind: 'file' },
    { label: '技能覆盖', path: path.join(userData, 'skills'), kind: 'dir' },
    { label: '导入的工作流', path: path.join(userData, 'comfy-workflows'), kind: 'dir' },
    { label: '提示词目录', path: path.join(userData, 'prompts'), kind: 'dir' },
    { label: '更新缓存', path: updaterCache, kind: 'dir' },
  ];
}

function reasonOf(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 按清单删，删不掉的如实回报（不假装成功）。
 *
 * @param {Array<{label: string, path: string, kind: 'file' | 'dir'}>} targets
 * @param {{ roots: string[], recreate?: string[] }} options
 *   roots   —— 只允许删这些目录之内的路径，写错也不会伤到别处
 *   recreate —— 删完要重建的空目录（数据库目录、素材目录）
 */
export function applyPlan(targets, { roots, recreate = [] }) {
  const report = { removed: [], failed: [], skipped: 0 };

  for (const target of targets) {
    if (!roots.some((root) => insideRoot(target.path, root))) {
      report.failed.push({ label: target.label, path: target.path, reason: '不在允许清理的目录内，已跳过' });
      continue;
    }
    if (!existsSync(target.path)) {
      report.skipped += 1;
      continue;
    }
    try {
      rmSync(target.path, { recursive: target.kind === 'dir', force: true, maxRetries: 3, retryDelay: 120 });
      report.removed.push(target.label);
    } catch (error) {
      report.failed.push({ label: target.label, path: target.path, reason: reasonOf(error) });
    }
  }

  // 目录重建：首次写库/存图时才创建，提前建好省掉一次「目录不存在」的错
  for (const dir of recreate) {
    try {
      mkdirSync(dir, { recursive: true });
    } catch {
      // 建不出来会在下次写入时报错，比在这里中断重置更好
    }
  }

  return report;
}
