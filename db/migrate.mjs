// 迁移执行器。
//
// 用法：
//   node --experimental-sqlite db/migrate.mjs [db 路径]     # 默认 data/starmix.db
//   node --experimental-sqlite db/migrate.mjs --status
//
// 规则：已应用的迁移文件不可再改（checksum 校验会拦住），要改就新增 0002_xxx.sql。

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataLayout, defaultDevDataRoot } from '../src/platform/core/data-layout.mjs';
import { pendingDestructiveMigrations } from '../src/platform/core/migration-policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(HERE, 'migrations');
const DEFAULT_DB = dataLayout(defaultDevDataRoot()).database;

/** 标记：这类迁移要自己关外键重建表，执行器不要外包事务 */
const NO_TRANSACTION = /^--\s*migrate:no-transaction\s*$/m;

/**
 * 打开数据库并设置连接级 PRAGMA。
 * foreign_keys 是连接级开关，每次开连接都必须显式打开，否则外键形同虚设。
 * @param {string} file
 */
export function openDatabase(file = DEFAULT_DB) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  return db;
}

/**
 * 按文件名顺序应用未执行的迁移，每个文件一个事务。
 * @param {DatabaseSync} db
 * @param {{ allowDestructive?: boolean }} [options]
 * @returns {string[]} 本次实际执行的文件名
 */
export function applyMigrations(db, { allowDestructive = false } = {}) {
  // 表不存在 = 全新库；破坏性迁移没有旧数据可删，不需要确认。
  const hadMigrationsTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'").get(),
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      version    TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT
  `);

  const done = new Map(
    db.prepare('SELECT version, checksum FROM _migrations').all().map((r) => [r.version, r.checksum]),
  );

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const destructive = hadMigrationsTable
    ? pendingDestructiveMigrations(files, new Set(done.keys()))
    : [];
  if (destructive.length > 0 && !allowDestructive) {
    throw new Error(
      `待执行的迁移会删除个人数据：${destructive.join('、')}。先导出备份，再加 --allow-destructive 重跑。`,
    );
  }

  const ran = [];
  for (const file of files) {
    const version = file.split('_')[0];
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex').slice(0, 16);
    const previous = done.get(version);

    if (previous) {
      if (previous !== checksum) {
        throw new Error(
          `迁移 ${file} 已应用但内容被修改（${previous} → ${checksum}）。` +
            '不要改已上线的迁移，请新增一个迁移文件。',
        );
      }
      continue;
    }

    // 重建表要先关外键，而 PRAGMA foreign_keys 在事务里是空操作：
    // 这类文件自己写 BEGIN / COMMIT，执行器不再外包一层。
    if (NO_TRANSACTION.test(sql)) {
      try {
        db.exec(sql);
        db.prepare('INSERT INTO _migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)').run(
          version,
          file,
          checksum,
          Date.now(),
        );
      } catch (error) {
        // 文件自己回滚；这里只负责把连接上的外键开关恢复，别让后续语句失去约束
        try {
          db.exec('PRAGMA foreign_keys = ON');
        } catch {
          /* 连接已坏就让它坏，下一次开库会重新设 */
        }
        throw new Error(`迁移 ${file} 执行失败：${error.message}`);
      }
      ran.push(file);
      continue;
    }

    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)').run(
        version,
        file,
        checksum,
        Date.now(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`迁移 ${file} 执行失败：${error.message}`);
    }
    ran.push(file);
  }
  return ran;
}

/** 打印迁移状态 */
export function migrationStatus(db) {
  applyMigrations(db);
  return db.prepare('SELECT version, name, applied_at FROM _migrations ORDER BY version').all();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const statusOnly = args.includes('--status');
  const allowDestructive = args.includes('--allow-destructive');
  const dbPath = args.find((a) => !a.startsWith('--')) ?? DEFAULT_DB;
  const db = openDatabase(dbPath);
  const ran = applyMigrations(db, { allowDestructive });
  // 0032 是破坏性清空：库记录已删，磁盘视频也一起清掉；被占用时留到下次
  if (ran.includes('0032_storyboard_format_v2.sql') && dbPath !== ':memory:') {
    const layout = dataLayout(defaultDevDataRoot());
    // 只清理与默认库同根的数据目录；显式传进来的临时库不去碰别处素材
    if (path.resolve(dbPath) === layout.database) {
      try {
        rmSync(path.join(layout.media, 'outputs'), { recursive: true, force: true });
      } catch {
        /* 文件被占用：库已经清空，残留文件下次再处理 */
      }
    }
  }
  if (statusOnly) {
    for (const row of migrationStatus(db)) {
      console.log(`${row.version}  ${row.name}  ${new Date(Number(row.applied_at)).toISOString()}`);
    }
  } else if (ran.length === 0) {
    console.log('没有待执行的迁移。');
  } else {
    for (const file of ran) console.log(`已应用 ${file}`);
  }
  console.log(`数据库：${dbPath}`);
  db.close();
}
