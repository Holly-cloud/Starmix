// 备份容器单测：分块写入、清单校验、解包还原、路径穿越与篡改检测。
// 用法：node scripts/test/test-backup.mjs

import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BackupReader,
  BackupWriter,
  assertSafeArchivePath,
} from '../../src/platform/core/backup-archive.mjs';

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

const root = path.join(process.cwd(), '.tmp');
mkdirSync(root, { recursive: true });
const scratch = mkdtempSync(path.join(root, 'backup-test-'));
const source = path.join(scratch, 'source');
const restored = path.join(scratch, 'restored');
mkdirSync(path.join(source, 'media'), { recursive: true });
mkdirSync(path.join(source, 'config'), { recursive: true });

/** 9MB 文件会跨过 3 个 4MB 分块，专门验分块与哈希 */
const big = Buffer.alloc(9 * 1024 * 1024 + 123);
for (let index = 0; index < big.length; index += 1) big[index] = index % 251;
writeFileSync(path.join(source, 'media', 'big.bin'), big);
writeFileSync(path.join(source, 'media', 'empty.bin'), Buffer.alloc(0));
writeFileSync(path.join(source, 'config', 'config.json'), '{"providers":[]}\n');

const archive = path.join(scratch, 'test.starmix');
const manifest = {
  format: 'starmix-backup',
  formatVersion: 1,
  appVersion: '9.9.9-test',
  createdAt: 1760000000000,
  schemaVersion: '0023',
  contents: {
    database: true,
    media: true,
    providers: true,
    secrets: false,
    skills: true,
    workflows: true,
  },
  stats: {
    projects: 2,
    episodes: 3,
    segments: 4,
    assets: 5,
    outputs: 6,
    providers: 1,
    mediaFiles: 2,
    mediaBytes: big.length,
    skills: 0,
    workflows: 1,
  },
};

try {
  console.log('[1] 写入与清单');
  check('分块写入并读出清单', () => {
    const writer = new BackupWriter(archive);
    writer.addFile('media/big.bin', path.join(source, 'media', 'big.bin'));
    writer.addFile('media/empty.bin', path.join(source, 'media', 'empty.bin'));
    writer.addFile('config/config.json', path.join(source, 'config', 'config.json'));
    writer.setManifest(manifest);
    writer.close();

    const reader = new BackupReader(archive);
    try {
      const read = reader.manifest();
      eq(read.formatVersion, 1, '格式版本');
      eq(read.schemaVersion, '0023', '数据版本');
      eq(read.stats.mediaFiles, 2, '素材数量');
      eq(reader.files().length, 3, '归档文件数量');
    } finally {
      reader.close();
    }
  });

  console.log('[2] 解包还原');
  check('大文件、空文件与小文件逐字节一致', () => {
    const reader = new BackupReader(archive);
    try {
      for (const file of reader.files()) {
        const dest = path.join(restored, ...file.path.split('/'));
        mkdirSync(path.dirname(dest), { recursive: true });
        reader.extract(file.path, dest);
      }
    } finally {
      reader.close();
    }
    const back = readFileSync(path.join(restored, 'media', 'big.bin'));
    eq(back.length, big.length, '大文件长度');
    eq(createHash('sha256').update(back).digest('hex'), createHash('sha256').update(big).digest('hex'), '大文件内容');
    eq(readFileSync(path.join(restored, 'media', 'empty.bin')).length, 0, '空文件长度');
    eq(readFileSync(path.join(restored, 'config', 'config.json'), 'utf8'), '{"providers":[]}\n', '配置内容');
  });

  console.log('[3] 路径与完整性');
  check('绝对路径、反斜杠与 .. 一律拒绝', () => {
    for (const bad of ['../evil', '/etc/passwd', 'a\\b', 'a//b', './a', 'C:/x', '']) {
      let threw = false;
      try {
        assertSafeArchivePath(bad);
      } catch {
        threw = true;
      }
      assert(threw, `应拒绝：${JSON.stringify(bad)}`);
    }
    assertSafeArchivePath('media/assets/a.png');
  });

  check('分块被篡改后解包会报错', () => {
    const db = new Database(archive);
    try {
      const row = db
        .prepare("SELECT data FROM archive_chunks WHERE path = 'media/big.bin' AND seq = 0")
        .get();
      const changed = Buffer.from(row.data);
      changed[0] ^= 0xff;
      db.prepare("UPDATE archive_chunks SET data = ? WHERE path = 'media/big.bin' AND seq = 0").run(changed);
    } finally {
      db.close();
    }

    const reader = new BackupReader(archive);
    try {
      let message = '';
      try {
        reader.extract('media/big.bin', path.join(scratch, 'broken.bin'));
      } catch (error) {
        message = error.message;
      }
      assert(message.includes('校验失败'), `应报校验失败，实际：${message}`);
    } finally {
      reader.close();
    }
  });

  check('普通 SQLite 文件不会被当成备份', () => {
    const plain = path.join(scratch, 'plain.starmix');
    const db = new Database(plain);
    db.exec('CREATE TABLE t (x INTEGER)');
    db.close();
    const reader = new BackupReader(plain);
    try {
      let message = '';
      try {
        reader.manifest();
      } catch (error) {
        message = error.message;
      }
      assert(message.includes('清单'), `应报缺少清单，实际：${message}`);
    } finally {
      reader.close();
    }
  });

  check('文本文件直接报读不出来', () => {
    const text = path.join(scratch, 'text.starmix');
    writeFileSync(text, 'not a database');
    let message = '';
    try {
      const reader = new BackupReader(text);
      try {
        reader.manifest();
      } finally {
        reader.close();
      }
    } catch (error) {
      message = error.message;
    }
    assert(message.includes('清单'), `应报清单读取失败，实际：${message}`);
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
