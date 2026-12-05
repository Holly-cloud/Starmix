// 个人数据的唯一根目录与目录布局。
//
// 只做路径计算，不读写文件：Electron 主进程、迁移脚本与单测共用同一套规则。
// 覆盖入口只有 STARMIX_DATA_DIR；库、素材、配置、技能都从它派生，
// 避免三个独立变量把同一份数据拆到不同位置。

import os from 'node:os';
import path from 'node:path';

export const LAYOUT_VERSION = 2;
const DATA_ROOT_ENV = 'STARMIX_DATA_DIR';

/**
 * @param {{ userData: string, env?: NodeJS.ProcessEnv }} input
 * @returns {string}
 */
export function resolveDataRoot({ userData, env = process.env }) {
  const override = env[DATA_ROOT_ENV];
  if (override && override.trim()) return path.resolve(override.trim());
  return path.join(path.resolve(userData), 'data');
}

/**
 * 数据根内部的固定布局。与备份归档里的相对路径保持一致：
 * db/starmix.db、media/、config/、skills/、comfy-workflows/、prompts/。
 * @param {string} root
 */
export function dataLayout(root) {
  const base = path.resolve(root);
  const dbDir = path.join(base, 'db');
  return {
    root: base,
    dbDir,
    database: path.join(dbDir, 'starmix.db'),
    dbWal: path.join(dbDir, 'starmix.db-wal'),
    dbShm: path.join(dbDir, 'starmix.db-shm'),
    media: path.join(base, 'media'),
    configDir: path.join(base, 'config'),
    config: path.join(base, 'config', 'config.json'),
    secrets: path.join(base, 'config', 'secrets.json'),
    skills: path.join(base, 'skills'),
    workflows: path.join(base, 'comfy-workflows'),
    prompts: path.join(base, 'prompts'),
    backups: path.join(base, 'backups'),
    layoutFile: path.join(base, '.layout.json'),
  };
}

/** target 是否在 root 之内（root 自身也算） */
export function insideRoot(target, root) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Electron 默认 userData 的等价路径，供不能启动 Electron 的脚本使用。
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, home?: string }} [options]
 */
export function defaultUserDataBase(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'starmix');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'starmix');
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'starmix');
}

/** 开发环境的独立 userData：与正式目录只差一个 -dev 后缀 */
export function defaultDevUserDataBase(options = {}) {
  return `${defaultUserDataBase(options)}-dev`;
}

/** 脚本未指定 STARMIX_DATA_DIR 时的开发数据根 */
export function defaultDevDataRoot(options = {}) {
  return dataLayout(resolveDataRoot({ userData: defaultDevUserDataBase(options) })).root;
}
