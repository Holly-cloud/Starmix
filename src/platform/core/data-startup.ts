// 启动时的一次性布局迁移：把旧位置的数据搬进数据根。
// 只在没有 STARMIX_DATA_DIR 覆盖时执行，自检与临时目录不会碰真实数据。

import { app } from 'electron';
import path from 'node:path';
import { isPackagedRuntime, userDataRoot } from './app-paths';
import { dataRoot } from './data-paths';
import { defaultUserDataBase } from './data-layout.mjs';
import { runDataLayoutMigration } from './data-migration.mjs';
import type { LayoutMigrationResult } from './data-migration.mjs';

function pick(root: string, name: string): string {
  return path.join(root, name);
}

export function migrateDataLayout(): LayoutMigrationResult | null {
  const override = process.env['STARMIX_DATA_DIR'];
  if (override && override.trim()) return null;

  const packaged = isPackagedRuntime();
  const userData = userDataRoot();
  const profile = packaged ? 'prod' : 'dev';
  const prodUserData = defaultUserDataBase({ platform: process.platform, env: process.env, home: app.getPath('home') });
  const prodConfig = path.join(prodUserData, 'config.json');
  const prodSecrets = path.join(prodUserData, 'secrets.json');
  const prodSkills = path.join(prodUserData, 'skills');
  const prodWorkflows = path.join(prodUserData, 'comfy-workflows');
  const prodPrompts = path.join(prodUserData, 'prompts');

  if (packaged) {
    return runDataLayoutMigration({
      dataRoot: dataRoot(),
      profile,
      legacy: {
        database: pick(userData, 'starmix.db'),
        media: pick(userData, 'media'),
        config: pick(userData, 'config.json'),
        secrets: pick(userData, 'secrets.json'),
        skills: pick(userData, 'skills'),
        workflows: pick(userData, 'comfy-workflows'),
        prompts: pick(userData, 'prompts'),
      },
    });
  }

  // 开发态：旧库在仓库 data/，旧配置在正式 userData（此前两者共用）。
  const repoData = path.join(app.getAppPath(), 'data');
  return runDataLayoutMigration({
    dataRoot: dataRoot(),
    profile,
    legacy: {
      database: pick(repoData, 'starmix.db'),
      media: pick(repoData, 'media'),
      config: prodConfig,
      secrets: prodSecrets,
      skills: prodSkills,
      workflows: prodWorkflows,
      prompts: prodPrompts,
    },
  });
}
