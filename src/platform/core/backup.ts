// 导出 / 导入软件数据。
//
// 备份是一个单文件 .starmix 容器（见 backup-archive.mjs），内容包含：
//   业务数据库快照（VACUUM INTO，含 WAL 里的最新提交）
//   media/          参考图与生成的视频
//   config/         config.json + secrets.json（模型服务、绑定与明文密钥）
//   skills/         用户改过的技能覆盖
//
// 导入是「抹掉本机现有数据后整体恢复」，语义和重置一致，所以要求手输确认词；
// 恢复前会把数据库与配置复制到 userData 下的 pre-restore-<时间戳>/，媒体太大不复制。

import Database from 'better-sqlite3';
import { app } from 'electron';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configPath, loadConfig } from '../config/config';
import { secretsPath } from '../config/secrets';
import { closeDatabase, getDatabase, openDatabase } from './db';
import { dataPaths } from './data-paths';
import { mediaRoot } from './media-paths';
import { skillsOverrideDir } from '../render/skills';
import { stopTunnel } from '../comfy/comfy-tunnel';
import { shutdownUpdater } from '../updater/updater';
import { relaunchApp } from './reset';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, BackupReader, BackupWriter } from './backup-archive.mjs';
import type { BackupFileInfo, BackupManifest } from './backup-archive.mjs';
import type { BackupSummary, BackupContents, BackupStats } from '../contract';

const APP_VERSION_FALLBACK = '0.0.0';

/** 允许出现在备份里的路径：多一个前缀都不行，避免导入时往任意位置写文件 */
function isManagedArchivePath(archivePath: string): boolean {
  if (archivePath === 'db/starmix.db') return true;
  if (archivePath === 'config/config.json' || archivePath === 'config/secrets.json') return true;
  // comfy-workflows/ 已经不再写入，但旧备份里有：留着这个前缀，旧备份才导得进来
  return ['media/', 'skills/', 'comfy-workflows/'].some((prefix) => archivePath.startsWith(prefix));
}

function countTable(table: string): number {
  const row = getDatabase().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return Number(row.n);
}

function latestSchemaVersion(): string {
  const row = getDatabase().prepare('SELECT MAX(version) AS version FROM _migrations').get() as
    | { version: string | null }
    | undefined;
  return row?.version ?? '0';
}

function countSkills(): number {
  const root = skillsOverrideDir();
  if (!existsSync(root)) return 0;
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).length;
}


const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 把目录树按相对路径写进备份；符号链接跳过，避免把外部目录带进来 */
async function addTree(
  writer: BackupWriter,
  prefix: string,
  root: string,
): Promise<{ files: number; bytes: number }> {
  if (!existsSync(root)) return { files: 0, bytes: 0 };
  let files = 0;
  let bytes = 0;
  const stack: string[] = [root];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relative = path.relative(root, full).split(path.sep).join('/');
      bytes += writer.addFile(`${prefix}/${relative}`, full);
      files += 1;
      // 大素材逐个处理，给主进程留出发送进度的机会
      await yieldToLoop();
    }
  }
  return { files, bytes };
}

function summaryOf(manifest: BackupManifest, fileSize: number): BackupSummary {
  return {
    appVersion: manifest.appVersion,
    createdAt: manifest.createdAt,
    schemaVersion: manifest.schemaVersion,
    contents: manifest.contents,
    stats: manifest.stats,
    fileSize,
  };
}

/** 导出：先写 .part，全部成功后再改名，失败不会留下半个「可用」的备份 */
export async function exportBackup(destPath: string): Promise<BackupSummary> {
  const partial = `${destPath}.part`;
  const snapshotDir = mkdtempSync(path.join(os.tmpdir(), 'starmix-export-'));
  const snapshot = path.join(snapshotDir, 'starmix.db');
  let writer: BackupWriter | null = null;
  try {
    // VACUUM INTO 会写出一份一致快照，包含 WAL 里已经提交但还没落主文件的数据
    getDatabase().exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);

    rmSync(partial, { force: true });
    writer = new BackupWriter(partial);
    writer.addFile('db/starmix.db', snapshot);

    const media = await addTree(writer, 'media', mediaRoot());
    await addTree(writer, 'skills', skillsOverrideDir());

    if (existsSync(configPath())) writer.addFile('config/config.json', configPath());
    const hasSecrets = existsSync(secretsPath());
    if (hasSecrets) writer.addFile('config/secrets.json', secretsPath());

    const config = loadConfig();
    const contents: BackupContents = {
      database: true,
      media: true,
      providers: true,
      secrets: hasSecrets,
      skills: true,
    };
    const stats: BackupStats = {
      projects: countTable('projects'),
      episodes: countTable('episodes'),
      segments: countTable('segments'),
      assets: countTable('assets'),
      outputs: countTable('outputs'),
      providers: config.providers.length,
      mediaFiles: media.files,
      mediaBytes: media.bytes,
      skills: countSkills(),
    };
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: app.getVersion() || APP_VERSION_FALLBACK,
      createdAt: Date.now(),
      schemaVersion: latestSchemaVersion(),
      contents,
      stats,
    };
    writer.setManifest(manifest);
    writer.close();
    writer = null;

    rmSync(destPath, { force: true });
    renameSync(partial, destPath);
    return summaryOf(manifest, statSync(destPath).size);
  } finally {
    writer?.close();
    rmSync(partial, { force: true });
    rmSync(snapshotDir, { recursive: true, force: true });
  }
}

/** 只读清单；不落盘、不改数据 */
export function inspectBackup(filePath: string): BackupSummary {
  if (!existsSync(filePath)) throw new Error('备份文件不存在');
  let reader: BackupReader | null = null;
  try {
    reader = new BackupReader(filePath);
    const manifest = reader.manifest();
    const files = reader.files() as BackupFileInfo[];
    if (!files.some((file) => file.path === 'db/starmix.db')) {
      throw new Error('备份不完整：缺少数据库');
    }
    return summaryOf(manifest, statSync(filePath).size);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.startsWith('备份') || message.startsWith('不是') ? message : `无法读取备份：${message}`);
  } finally {
    reader?.close();
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** 落盘前先确认解出来的确实是一份能用的 Starmix 数据库 */
function validateStagedDatabase(dbFile: string): void {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (integrity.integrity_check !== 'ok') {
      throw new Error('备份里的数据库完整性检查未通过');
    }
    const tables = db
      .prepare(
        `SELECT COUNT(*) AS n FROM sqlite_master
          WHERE type = 'table' AND name IN ('projects', 'episodes', '_migrations')`,
      )
      .get() as { n: number };
    if (Number(tables.n) !== 3) {
      throw new Error('备份里的数据库缺少项目表，可能不是 Starmix 数据');
    }
  } finally {
    db.close();
  }
}

/** 同卷优先用 rename；跨卷才退回复制，复制成功后删源 */
function movePath(source: string, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    renameSync(source, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    cpSync(source, target, { recursive: true, force: true });
    rmSync(source, { recursive: true, force: true });
  }
}

/** 把现有数据挪到恢复前副本目录；返回是否真的移动过 */
function moveAside(source: string, target: string): boolean {
  if (!existsSync(source)) return false;
  movePath(source, target);
  return true;
}

function placeFileIfPresent(staged: string, target: string): boolean {
  if (!existsSync(staged)) return false;
  movePath(staged, target);
  return true;
}

function placeDir(staged: string, target: string): void {
  if (existsSync(staged)) {
    movePath(staged, target);
    return;
  }
  mkdirSync(target, { recursive: true });
}

/**
 * 用备份覆盖本机数据并重启。
 * 调用方必须已经拿确认词校验过；这里只负责「校验完整 → 留退路 → 替换」。
 */
export async function restoreBackup(filePath: string): Promise<void> {
  const summary = inspectBackup(filePath);
  const localSchema = latestSchemaVersion();
  if (summary.schemaVersion > localSchema) {
    throw new Error(`备份的数据版本是 ${summary.schemaVersion}，比当前应用支持的 ${localSchema} 新，请先升级 Starmix`);
  }

  const busy = getDatabase()
    .prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')")
    .get() as { n: number };
  if (Number(busy.n) > 0) {
    throw new Error('还有生成任务在跑，先等它结束或取消，再导入备份');
  }

  const reader = new BackupReader(filePath);
  let staging = '';
  try {
    const stagingRoot = dataPaths().root;
    mkdirSync(stagingRoot, { recursive: true });
    staging = mkdtempSync(path.join(stagingRoot, '.restore-'));
    for (const file of reader.files() as BackupFileInfo[]) {
      if (!isManagedArchivePath(file.path)) {
        throw new Error(`备份里有不认识的路径，已中止：${file.path}`);
      }
      const dest = path.join(staging, ...file.path.split('/'));
      mkdirSync(path.dirname(dest), { recursive: true });
      reader.extract(file.path, dest);
      await yieldToLoop();
    }
    reader.close();
    const stagedDb = path.join(staging, 'db', 'starmix.db');
    if (!existsSync(stagedDb)) {
      throw new Error('备份不完整：缺少数据库');
    }
    validateStagedDatabase(stagedDb);

    const layout = dataPaths();
    const safety = path.join(layout.backups, `pre-restore-${stamp()}`);
    mkdirSync(safety, { recursive: true });

    const dbFile = layout.database;
    closeDatabase();
    stopTunnel();
    shutdownUpdater();

    // 先改名挪走旧数据，再放入备份内容；任何一步失败都能按相反顺序还原。
    const aside: Array<{ from: string; to: string }> = [];
    const placed: string[] = [];
    const moveCurrent = (source: string, target: string): void => {
      if (moveAside(source, target)) aside.push({ from: source, to: target });
    };

    try {
      for (const suffix of ['', '-wal', '-shm']) {
        moveCurrent(`${dbFile}${suffix}`, path.join(safety, 'db', `starmix.db${suffix}`));
      }
      moveCurrent(layout.config, path.join(safety, 'config', 'config.json'));
      moveCurrent(layout.secrets, path.join(safety, 'config', 'secrets.json'));
      moveCurrent(layout.skills, path.join(safety, 'skills'));
      moveCurrent(layout.media, path.join(safety, 'media'));

      movePath(stagedDb, dbFile);
      placed.push(dbFile);
      for (const [staged, target] of [
        [path.join(staging, 'config', 'config.json'), layout.config],
        [path.join(staging, 'config', 'secrets.json'), layout.secrets],
      ] as const) {
        if (placeFileIfPresent(staged, target)) placed.push(target);
      }
      for (const [staged, target] of [
        [path.join(staging, 'skills'), layout.skills],
        [path.join(staging, 'media'), layout.media],
      ] as const) {
        placeDir(staged, target);
        placed.push(target);
      }
    } catch (error) {
      for (const target of placed.reverse()) rmSync(target, { recursive: true, force: true });
      for (const item of aside.reverse()) movePath(item.to, item.from);
      // 数据可能换到一半；先让主进程还能开库，再把退路告诉用户
      try {
        openDatabase();
      } catch {
        /* 开不起来就只能让用户重启；安全副本仍在 safety 目录 */
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`恢复过程中失败：${message}。替换前的数据在 ${safety}`);
    }

    relaunchApp();
  } finally {
    try {
      reader.close();
    } catch {
      /* 已关过 */
    }
    if (staging) rmSync(staging, { recursive: true, force: true });
  }
}
