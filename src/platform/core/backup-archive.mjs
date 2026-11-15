// 备份文件的容器格式：一个独立的 SQLite 文件，里面按 4MB 分块存业务库、媒体与配置。
//
// 为什么不压缩成 zip：项目没有 zip 依赖，而 Node 自带的能力做不出流式 ZIP；
// 用 SQLite 当容器则可以直接沿用 better-sqlite3，单文件、可校验、可跨平台，
// 分块还避开了 SQLite 单个 BLOB 的上限。文件后缀用 .starmix，普通 SQLite 工具可打开查看。
//
// 放在 .mjs 里是为了能用临时目录直接单测；主进程通过 .d.mts 拿到类型。

import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync, statSync, writeSync } from 'node:fs';

export const BACKUP_FORMAT = 'starmix-backup';
export const BACKUP_FORMAT_VERSION = 1;

/** 分块大小：兼顾内存占用与写入次数 */
const CHUNK_SIZE = 4 * 1024 * 1024;

const SCHEMA = `
  CREATE TABLE archive_manifest (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE archive_files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, sha256 TEXT NOT NULL) STRICT;
  CREATE TABLE archive_chunks (path TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, seq)) STRICT;
`;

/** 只允许归档内使用正斜杠相对路径；拒绝绝对路径、`..` 与反斜杠 */
export function assertSafeArchivePath(archivePath) {
  const segments = String(archivePath).split('/');
  if (
    !archivePath ||
    archivePath.includes('\\') ||
    archivePath.startsWith('/') ||
    /^[a-zA-Z]:/.test(archivePath) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`备份内路径不合法：${archivePath}`);
  }
}

export class BackupWriter {
  /** @param {string} filePath */
  constructor(filePath) {
    this.db = new Database(filePath);
    // 写到临时文件、成功后整体改名；崩溃时最多留下一个 .part，不需要日志回放。
    this.db.pragma('journal_mode = OFF');
    this.db.pragma('synchronous = OFF');
    this.db.exec(SCHEMA);
    this.insertFile = this.db.prepare('INSERT INTO archive_files (path, size, sha256) VALUES (?, ?, ?)');
    this.insertChunk = this.db.prepare('INSERT INTO archive_chunks (path, seq, data) VALUES (?, ?, ?)');
    this.insertManifest = this.db.prepare('INSERT INTO archive_manifest (key, value) VALUES (?, ?)');
  }

  /**
   * 把一个磁盘文件分块写入归档，返回字节数。
   * @param {string} archivePath
   * @param {string} diskPath
   */
  addFile(archivePath, diskPath) {
    assertSafeArchivePath(archivePath);
    const expected = statSync(diskPath).size;
    const hash = createHash('sha256');
    const fd = openSync(diskPath, 'r');
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
    let seq = 0;
    let total = 0;
    try {
      this.db.transaction(() => {
        for (;;) {
          const read = readSync(fd, buffer, 0, CHUNK_SIZE, null);
          if (read === 0) break;
          const chunk = Buffer.from(buffer.subarray(0, read));
          hash.update(chunk);
          this.insertChunk.run(archivePath, seq, chunk);
          seq += 1;
          total += read;
        }
        if (total !== expected) {
          throw new Error(`读取文件不完整：${diskPath}（期望 ${expected} 字节，实际 ${total}）`);
        }
        this.insertFile.run(archivePath, total, hash.digest('hex'));
      })();
    } finally {
      closeSync(fd);
    }
    return total;
  }

  /** @param {object} manifest */
  setManifest(manifest) {
    this.insertManifest.run('manifest', JSON.stringify(manifest));
  }

  close() {
    this.db.close();
  }
}

export class BackupReader {
  /** @param {string} filePath */
  constructor(filePath) {
    this.db = new Database(filePath, { readonly: true, fileMustExist: true });
  }

  manifest() {
    let row;
    try {
      row = this.db.prepare("SELECT value FROM archive_manifest WHERE key = 'manifest'").get();
    } catch {
      throw new Error('备份格式损坏，无法读取清单');
    }
    if (!row) throw new Error('备份缺少清单，可能不是 Starmix 备份文件');
    let value;
    try {
      value = JSON.parse(row.value);
    } catch {
      throw new Error('备份清单损坏，无法解析');
    }
    if (value.format !== BACKUP_FORMAT) throw new Error('不是 Starmix 备份文件');
    if (typeof value.formatVersion !== 'number' || value.formatVersion > BACKUP_FORMAT_VERSION) {
      throw new Error('备份来自更新版本的 Starmix，请先升级应用再导入');
    }
    if (!value.contents || !value.stats || typeof value.schemaVersion !== 'string' || !value.schemaVersion) {
      throw new Error('备份清单不完整');
    }
    return value;
  }

  files() {
    return this.db.prepare('SELECT path, size, sha256 FROM archive_files ORDER BY path').all();
  }

  /**
   * 解出一个文件到 destPath，边写边校验长度与 sha256。
   * 校验失败时保留半成品也没关系：调用方会整个删掉暂存目录。
   * @param {string} archivePath
   * @param {string} destPath
   */
  extract(archivePath, destPath) {
    assertSafeArchivePath(archivePath);
    const info = this.db
      .prepare('SELECT path, size, sha256 FROM archive_files WHERE path = ?')
      .get(archivePath);
    if (!info) throw new Error(`备份里没有这个文件：${archivePath}`);

    const hash = createHash('sha256');
    let total = 0;
    const fd = openSync(destPath, 'wx');
    try {
      const rows = this.db
        .prepare('SELECT data FROM archive_chunks WHERE path = ? ORDER BY seq')
        .iterate(archivePath);
      for (const row of rows) {
        const chunk = Buffer.from(row.data);
        hash.update(chunk);
        writeSync(fd, chunk);
        total += chunk.length;
      }
    } finally {
      closeSync(fd);
    }

    if (total !== Number(info.size) || hash.digest('hex') !== info.sha256) {
      throw new Error(`备份文件校验失败：${archivePath}`);
    }
  }

  close() {
    this.db.close();
  }
}
