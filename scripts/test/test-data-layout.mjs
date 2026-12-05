// 数据根布局、旧数据迁移与配置版本闸门。
// 用法：node scripts/test/test-data-layout.mjs

import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  dataLayout,
  defaultDevDataRoot,
  insideRoot,
  resolveDataRoot,
} from '../../src/platform/core/data-layout.mjs';
import { readLayoutMarker, runDataLayoutMigration } from '../../src/platform/core/data-migration.mjs';
import { configVersionProblem } from '../../src/platform/config/config-version.mjs';
import { pendingDestructiveMigrations } from '../../src/platform/core/migration-policy.mjs';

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

const scratch = mkdtempSync(path.join(os.tmpdir(), 'starmix-data-layout-'));

function makeDb(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT);
      CREATE TABLE episodes (id TEXT PRIMARY KEY, project_id TEXT);
      CREATE TABLE _migrations (version TEXT PRIMARY KEY);
    `);
    db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)').run('prj_1', value);
    db.prepare('INSERT INTO episodes (id, project_id) VALUES (?, ?)').run('ep_1', 'prj_1');
    db.prepare('INSERT INTO _migrations (version) VALUES (?)').run('0033');
  } finally {
    db.close();
  }
}

function projectName(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return db.prepare('SELECT name FROM projects WHERE id = ?').get('prj_1').name;
  } finally {
    db.close();
  }
}

try {
  check('数据根：默认在 userData 下，STARMIX_DATA_DIR 优先', () => {
    assert.equal(resolveDataRoot({ userData: 'C:/Users/x/AppData/Roaming/starmix', env: {} }), path.join('C:/Users/x/AppData/Roaming/starmix', 'data'));
    assert.equal(
      resolveDataRoot({ userData: 'C:/Users/x/AppData/Roaming/starmix', env: { STARMIX_DATA_DIR: 'D:/starmix-data' } }),
      path.resolve('D:/starmix-data'),
    );
  });

  check('数据根内部布局固定且全部落在根内', () => {
    const layout = dataLayout('C:/tmp/starmix-data');
    assert.equal(layout.database, path.join(layout.root, 'db', 'starmix.db'));
    assert.equal(layout.media, path.join(layout.root, 'media'));
    assert.equal(layout.config, path.join(layout.root, 'config', 'config.json'));
    assert.equal(layout.secrets, path.join(layout.root, 'config', 'secrets.json'));
    assert.equal(layout.skills, path.join(layout.root, 'skills'));
    for (const value of Object.values(layout)) {
      if (typeof value === 'string') assert.ok(insideRoot(value, layout.root), `路径跑出数据根：${value}`);
    }
  });

  check('开发数据根带 -dev 后缀', () => {
    const base = defaultDevDataRoot({ platform: 'win32', env: { APPDATA: 'C:/Users/x/AppData/Roaming' }, home: 'C:/Users/x' });
    assert.ok(base.endsWith(path.join('starmix-dev', 'data')), base);
  });

  check('破坏性迁移在旧库上会被拦下，新库放行', () => {
    const files = ['0032_storyboard_format_v2.sql', '0033_scene_four_view.sql'];
    assert.deepEqual(pendingDestructiveMigrations(files, new Set()), ['0032_storyboard_format_v2.sql']);
    assert.deepEqual(pendingDestructiveMigrations(files, new Set(['0032'])), []);
  });

  check('配置版本高于当前应用时拒绝写入', () => {
    assert.equal(configVersionProblem({ version: 2 }).tooNew, false);
    assert.equal(configVersionProblem({}).tooNew, false);
    const problem = configVersionProblem({ version: 3 });
    assert.equal(problem.tooNew, true);
    assert.ok(problem.message.includes('更新版本'));
  });

  check('旧数据一次性迁移：只复制、不删除', () => {
    const root = path.join(scratch, 'migrate-ok');
    const legacy = path.join(root, 'legacy');
    const dbFile = path.join(legacy, 'starmix.db');
    makeDb(dbFile, '旧项目');
    mkdirSync(path.join(legacy, 'media', 'assets'), { recursive: true });
    writeFileSync(path.join(legacy, 'media', 'assets', 'a.png'), 'png');
    writeFileSync(path.join(legacy, 'config.json'), '{"version":2}\n');
    writeFileSync(path.join(legacy, 'secrets.json'), '{"items":{}}\n');
    mkdirSync(path.join(legacy, 'skills', 's1'), { recursive: true });
    writeFileSync(path.join(legacy, 'skills', 's1', 'system.md'), 'x');

    const dataRoot = path.join(root, 'data');
    const result = runDataLayoutMigration({
      dataRoot,
      profile: 'prod',
      legacy: {
        database: dbFile,
        media: path.join(legacy, 'media'),
        config: path.join(legacy, 'config.json'),
        secrets: path.join(legacy, 'secrets.json'),
        skills: path.join(legacy, 'skills'),
      },
    });

    assert.equal(result.status, 'migrated');
    const layout = dataLayout(dataRoot);
    assert.equal(projectName(layout.database), '旧项目');
    assert.ok(existsSync(path.join(layout.media, 'assets', 'a.png')));
    assert.ok(existsSync(layout.config));
    assert.ok(existsSync(layout.secrets));
    assert.ok(existsSync(path.join(layout.skills, 's1', 'system.md')));
    assert.equal(readLayoutMarker(layout).layout, 2);
    assert.ok(existsSync(dbFile), '旧数据库应原样保留');
    assert.ok(existsSync(path.join(legacy, 'media', 'assets', 'a.png')), '旧素材应原样保留');
  });

  check('目标已有库时不合并、不覆盖', () => {
    const root = path.join(scratch, 'migrate-both');
    const legacy = path.join(root, 'legacy');
    const target = path.join(root, 'data');
    makeDb(path.join(legacy, 'starmix.db'), '旧项目');
    makeDb(path.join(target, 'db', 'starmix.db'), '新项目');

    const result = runDataLayoutMigration({
      dataRoot: target,
      profile: 'prod',
      legacy: { database: path.join(legacy, 'starmix.db') },
    });
    assert.equal(result.status, 'both');
    assert.equal(projectName(path.join(target, 'db', 'starmix.db')), '新项目');
    assert.equal(projectName(path.join(legacy, 'starmix.db')), '旧项目');
  });

  check('没有旧数据时也能建立布局标记', () => {
    const target = path.join(scratch, 'empty');
    const result = runDataLayoutMigration({
      dataRoot: target,
      profile: 'dev',
      legacy: { database: path.join(scratch, 'missing.db') },
    });
    assert.equal(result.status, 'empty');
    const marker = readLayoutMarker(dataLayout(target));
    assert.equal(marker.layout, 2);
    assert.equal(marker.profile, 'dev');
  });

  check('布局标记存在时，重置后不会从旧位置回灌', () => {
    const root = path.join(scratch, 'no-reimport');
    const legacy = path.join(root, 'legacy', 'starmix.db');
    const dataRoot = path.join(root, 'data');
    makeDb(legacy, '旧项目');
    const first = runDataLayoutMigration({
      dataRoot,
      profile: 'prod',
      legacy: { database: legacy },
    });
    assert.equal(first.status, 'migrated');

    // 模拟应用内重置：只清掉数据根里的库，旧位置与布局标记仍在
    rmSync(dataLayout(dataRoot).database, { force: true });
    const second = runDataLayoutMigration({
      dataRoot,
      profile: 'prod',
      legacy: { database: legacy },
    });
    assert.equal(second.status, 'empty');
    assert.equal(existsSync(dataLayout(dataRoot).database), false, '不能把旧库重新搬回来');
  });

  check('目标库损坏时中止，不拿旧库覆盖', () => {
    const root = path.join(scratch, 'broken-target');
    const target = path.join(root, 'data');
    const legacy = path.join(root, 'legacy', 'starmix.db');
    makeDb(legacy, '旧项目');
    mkdirSync(path.dirname(path.join(target, 'db', 'starmix.db')), { recursive: true });
    writeFileSync(path.join(target, 'db', 'starmix.db'), 'not a database');
    let message = '';
    try {
      runDataLayoutMigration({
        dataRoot: target,
        profile: 'prod',
        legacy: { database: legacy },
      });
    } catch (error) {
      message = error.message;
    }
    assert.ok(message.length > 0, '损坏的目标库应报错');
    assert.ok(existsSync(legacy), '旧库不能被覆盖或删除');
  });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const total = pass + failures.length;
console.log(`\n${pass} 项通过，${failures.length} 项失败（共 ${total} 项）`);
if (failures.length) process.exitCode = 1;
