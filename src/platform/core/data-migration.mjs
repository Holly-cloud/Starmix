// 一次性把旧位置的数据搬进数据根。
//
// 原则：只复制、不删除；目标已有数据时不合并、不覆盖。
// 中断后可以重跑：已经到位的库或目录会跳过，旧位置始终保留。

import Database from 'better-sqlite3';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dataLayout, LAYOUT_VERSION } from './data-layout.mjs';

/** @param {string} file */
function validateDatabase(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (!integrity || integrity.integrity_check !== 'ok') {
      throw new Error('数据库完整性检查未通过');
    }
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM sqlite_master
          WHERE type = 'table' AND name IN ('projects', 'episodes', '_migrations')`,
      )
      .get();
    if (!row || Number(row.n) !== 3) {
      throw new Error('数据库缺少项目表，可能不是 Starmix 数据');
    }
  } finally {
    db.close();
  }
}

/** @param {string} source @param {string} target */
function copyDatabase(source, target) {
  const temporary = `${target}.migrating`;
  rmSync(temporary, { force: true });
  rmSync(`${temporary}-wal`, { force: true });
  rmSync(`${temporary}-shm`, { force: true });
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    // VACUUM INTO 会写出一致快照，包含 WAL 里已提交但还没落主文件的数据
    db.exec(`VACUUM INTO '${temporary.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  // 校验通过才改名到正式位置；中途失败最多留下 .migrating，旧库不受影响
  validateDatabase(temporary);
  renameSync(temporary, target);
}

/** @param {string} root */
function treeStats(root) {
  let files = 0;
  let bytes = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files += 1;
        bytes += statSync(full).size;
      }
    }
  }
  return { files, bytes };
}

/** @param {string} source @param {string} target */
function copyDirectoryIfMissing(source, target) {
  if (!existsSync(source)) return false;
  if (existsSync(target)) {
    const entries = readdirSync(target);
    if (entries.length > 0) return false;
    rmSync(target, { recursive: true, force: true });
  }
  mkdirSync(target, { recursive: true });
  cpSync(source, target, { recursive: true, force: true });
  const from = treeStats(source);
  const to = treeStats(target);
  if (from.files !== to.files || from.bytes !== to.bytes) {
    throw new Error(`目录复制不完整：${source}`);
  }
  return true;
}

/** @param {string} source @param {string} target */
function copyFileIfMissing(source, target) {
  if (!existsSync(source) || existsSync(target)) return false;
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, { force: true });
  if (statSync(source).size !== statSync(target).size) {
    throw new Error(`文件复制不完整：${source}`);
  }
  return true;
}

/** @param {ReturnType<typeof dataLayout>} layout @param {string} profile @param {string[]} migratedFrom */
function writeMarker(layout, profile, migratedFrom) {
  const body = {
    layout: LAYOUT_VERSION,
    profile,
    createdAt: Date.now(),
    migratedFrom,
  };
  writeFileSync(layout.layoutFile, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

/** @param {ReturnType<typeof dataLayout>} layout */
function ensureDirectories(layout) {
  for (const dir of [layout.dbDir, layout.media, layout.configDir, layout.skills, layout.workflows, layout.prompts, layout.backups]) {
    mkdirSync(dir, { recursive: true });
  }
}

/**
 * @param {ReturnType<typeof dataLayout>} layout
 * @returns {{ layout: number, profile?: string } | null}
 */
export function readLayoutMarker(layout) {
  if (!existsSync(layout.layoutFile)) return null;
  try {
    const parsed = JSON.parse(readFileSync(layout.layoutFile, 'utf8'));
    if (!parsed || typeof parsed.layout !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @param {{
 *   dataRoot: string,
 *   profile: 'prod' | 'dev',
 *   legacy: {
 *     database?: string | null,
 *     media?: string | null,
 *     config?: string | null,
 *     secrets?: string | null,
 *     skills?: string | null,
 *     workflows?: string | null,
 *     prompts?: string | null,
 *   },
 * }} input
 * @returns {{ status: 'ready' | 'migrated' | 'both' | 'empty', copied: string[], legacyFound: string[] }}
 */
export function runDataLayoutMigration({ dataRoot, profile, legacy }) {
  const layout = dataLayout(dataRoot);
  mkdirSync(layout.root, { recursive: true });
  ensureDirectories(layout);

  // 布局标记一旦写入，说明首次迁移已经完成；之后即使库被重置清空，
  // 也不能再从旧位置把数据搬回来。重置后的空库由 openDatabase 重建。
  const marker = readLayoutMarker(layout);
  if (marker && marker.layout >= LAYOUT_VERSION) {
    return {
      status: existsSync(layout.database) ? 'ready' : 'empty',
      copied: [],
      legacyFound: [],
    };
  }

  const legacyFound = Object.entries(legacy)
    .filter(([, value]) => typeof value === 'string' && value && existsSync(value))
    .map(([key]) => key);

  const targetHasDb = existsSync(layout.database);
  const legacyHasDb = Boolean(legacy.database && existsSync(legacy.database));

  if (targetHasDb) {
    validateDatabase(layout.database);
    // 两边都有库：不合并，使用目标库，旧库原样保留
    if (!readLayoutMarker(layout)) writeMarker(layout, profile, legacyFound);
    return { status: legacyHasDb ? 'both' : 'ready', copied: [], legacyFound };
  }

  const copied = [];
  if (legacyHasDb) {
    copyDatabase(/** @type {string} */ (legacy.database), layout.database);
    copied.push('database');
  }

  const pairs = [
    ['media', legacy.media, layout.media, 'dir'],
    ['skills', legacy.skills, layout.skills, 'dir'],
    ['workflows', legacy.workflows, layout.workflows, 'dir'],
    ['prompts', legacy.prompts, layout.prompts, 'dir'],
    ['config', legacy.config, layout.config, 'file'],
    ['secrets', legacy.secrets, layout.secrets, 'file'],
  ];

  for (const [name, source, target, kind] of pairs) {
    if (typeof source !== 'string') continue;
    const moved = kind === 'dir' ? copyDirectoryIfMissing(source, target) : copyFileIfMissing(source, target);
    if (moved) copied.push(name);
  }

  writeMarker(layout, profile, legacyFound);
  if (!legacyHasDb && copied.length === 0) return { status: 'empty', copied, legacyFound };
  return { status: 'migrated', copied, legacyFound };
}
