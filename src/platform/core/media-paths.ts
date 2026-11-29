// 素材库路径：多个业务域（资产、画布、备份、重置）都要用，放在平台层，
// 避免它们为了一个路径函数反向依赖资产域。

import { app } from 'electron';
import path from 'node:path';
import { isPackagedRuntime } from './app-paths';

export function mediaRoot(): string {
  // 自检必须能指到临时目录，否则会往真实的素材库里灌假图、假视频
  const override = process.env['STARMIX_MEDIA_DIR'];
  if (override) return path.resolve(override.trim());
  return isPackagedRuntime() ? path.join(app.getPath('userData'), 'media') : path.join(app.getAppPath(), 'data', 'media');
}

export function toMediaUrl(filePath: string): string {
  return `starmix-media://local/${filePath.split(path.sep).join('/')}`;
}
