// 素材库路径：多个业务域（资产、画布、备份、重置）都要用，放在平台层，
// 避免它们为了一个路径函数反向依赖资产域。
//
// 素材根由数据根派生，不再单独读环境变量；否则只改一个变量就会把库和素材拆开。

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPaths } from './data-paths';

export function mediaRoot(): string {
  return dataPaths().media;
}

export function toMediaUrl(filePath: string): string {
  return `starmix-media://local/${filePath.split(path.sep).join('/')}`;
}

/** 画布等界面传回的媒体地址还原成本地路径；不认识的协议返回 null。 */
export function fileFromMediaUrl(url: string): string | null {
  const value = url.trim();
  if (!value) return null;
  if (value.startsWith('starmix-media://local/')) {
    return path.join(mediaRoot(), decodeURIComponent(value.slice('starmix-media://local/'.length)));
  }
  if (value.startsWith('file://')) {
    try {
      return fileURLToPath(value);
    } catch {
      return null;
    }
  }
  return path.isAbsolute(value) ? value : null;
}
