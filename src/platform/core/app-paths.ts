// 配置类文件的根目录。
// 默认是 app.getPath('userData')；自检时用 STARMIX_CONFIG_DIR 指到临时目录，
// 避免测试写坏真实配置与密钥。

import { app } from 'electron';
import path from 'node:path';

export function userDataRoot(): string {
  const override = process.env['STARMIX_CONFIG_DIR'];
  if (override && override.trim()) return path.resolve(override.trim());
  return app.getPath('userData');
}
