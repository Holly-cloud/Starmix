// 主进程独占数据库连接。
// 渲染进程永远不碰 SQL：它只有 IPC 白名单，库结构与密钥都留在这一侧。

import Database from 'better-sqlite3';
import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isPackagedRuntime, resourceRoots } from './app-paths';
import { mediaRoot } from './media-paths';

let connection: Database.Database | null = null;
let openedPath = '';

/** 开发期读项目内的 data/starmix.db；打包后落到用户数据目录，可用 STARMIX_DB 覆盖 */
export function resolveDatabasePath(): string {
  const override = process.env.STARMIX_DB;
  if (override) return path.resolve(override);
  if (isPackagedRuntime()) return path.join(app.getPath('userData'), 'starmix.db');
  return path.join(app.getAppPath(), 'data', 'starmix.db');
}

function resolveMigrationsDir(): string {
  const candidates = resourceRoots().map((root) => path.join(root, 'db', 'migrations'));
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`找不到迁移目录，已尝试：${candidates.join('、')}`);
  return found;
}

/**
 * 与 db/migrate.mjs 同一套规则：按文件名顺序、单文件事务、checksum 守卫。
 * 这里用 better-sqlite3 实现，是因为主进程不能用实验性的 node:sqlite。
 *
 * 例外：标了 `-- migrate:no-transaction` 的文件要自己关外键重建表
 * （PRAGMA foreign_keys 在事务里是空操作），执行器不再外包事务。
 */
const NO_TRANSACTION = /^--\s*migrate:no-transaction\s*$/m;

function runMigrations(conn: Database.Database): string[] {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      version    TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT
  `);

  const applied = new Map<string, string>();
  const rows = conn.prepare('SELECT version, checksum FROM _migrations').all() as Array<{
    version: string;
    checksum: string;
  }>;
  for (const row of rows) applied.set(row.version, row.checksum);

  const dir = resolveMigrationsDir();
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const executed: string[] = [];
  for (const file of files) {
    const version = file.split('_')[0];
    const sql = readFileSync(path.join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex').slice(0, 16);
    const previous = applied.get(version);

    if (previous) {
      if (previous !== checksum) {
        throw new Error(`迁移 ${file} 已应用但内容被修改，请新增迁移文件而不是改旧的`);
      }
      continue;
    }

    if (NO_TRANSACTION.test(sql)) {
      try {
        conn.exec(sql);
        conn
          .prepare('INSERT INTO _migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
          .run(version, file, checksum, Date.now());
      } catch (error) {
        // 文件自己带了 BEGIN；出错时把还开着的事务回滚掉，别让下一次开库接到半截状态
        if (conn.inTransaction) conn.exec('ROLLBACK');
        throw error;
      } finally {
        // 无论成败都把连接级外键开关恢复：后面的语句不能失去约束
        conn.pragma('foreign_keys = ON');
      }
      executed.push(file);
      continue;
    }

    conn.transaction(() => {
      conn.exec(sql);
      conn
        .prepare('INSERT INTO _migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
        .run(version, file, checksum, Date.now());
    })();
    executed.push(file);
  }
  return executed;
}

export interface DatabaseHandle {
  db: Database.Database;
  path: string;
  migrated: string[];
}

export function openDatabase(): DatabaseHandle {
  if (connection) return { db: connection, path: openedPath, migrated: [] };

  const file = resolveDatabasePath();
  mkdirSync(path.dirname(file), { recursive: true });

  const conn = new Database(file);
  conn.pragma('journal_mode = WAL');
  // 外键是连接级开关，漏了它所有 ON DELETE CASCADE 都会静默失效
  conn.pragma('foreign_keys = ON');

  const migrated = runMigrations(conn);
  // 0032 是破坏性清空：库记录已删，磁盘视频也一起清掉；被占用时留到下次
  if (migrated.includes('0032_storyboard_format_v2.sql')) {
    try {
      rmSync(path.join(mediaRoot(), 'outputs'), { recursive: true, force: true });
    } catch {
      /* 文件被占用：库已经清空，残留文件下次再处理 */
    }
  }

  // 上次是异常退出的：排队/运行中的任务已经没人管了，标成失败，
  // 免得界面上永远停着一条「生成中」。
  conn
    .prepare(
      `UPDATE jobs SET status = 'failed', error_message = '应用退出，任务中断', finished_at = ?
        WHERE status IN ('queued', 'running')`,
    )
    .run(Date.now());

  // 画布有自己的运行记录，与通用任务保持同一终态，避免重启后节点永久显示「生成中」。
  conn
    .prepare(
      `UPDATE creation_canvas_runs SET status = 'failed', error_message = '应用退出，任务中断', finished_at = ?
        WHERE status IN ('queued', 'running')`,
    )
    .run(Date.now());

  connection = conn;
  openedPath = file;
  return { db: conn, path: file, migrated };
}

export function getDatabase(): Database.Database {
  if (!connection) throw new Error('数据库尚未打开');
  return connection;
}

export function closeDatabase(): void {
  connection?.close();
  connection = null;
  openedPath = '';
}
