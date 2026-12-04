// 四视图解码与裁切：纯判断在 four-view-core，这里只做 Electron 的位图操作。

import { nativeImage } from 'electron';
import { fourViewCropRects, validateFourViewBitmap } from './four-view-core.mjs';

export interface FourViewPart {
  key: string;
  dataUrl: string;
  width: number;
  height: number;
}

export type FourViewSplit =
  | { ok: true; parts: FourViewPart[] }
  | { ok: false; reason: string };

export function splitFourView(dataUrl: string): FourViewSplit {
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) return { ok: false, reason: '四视图图片数据无效' };
  const { width, height } = image.getSize();
  if (width < 300 || height < 160) return { ok: false, reason: '四视图图片尺寸过小，无法切分' };

  const validation = validateFourViewBitmap({ bitmap: image.toBitmap(), width, height });
  if (!validation.valid || !validation.vertical || !validation.horizontal) {
    return { ok: false, reason: validation.reason || '未检测到标准 2×2 分隔线' };
  }

  const parts = fourViewCropRects(width, height, validation.vertical.index, validation.horizontal.index).map((rect) => {
    const cropped = image.crop(rect);
    if (cropped.isEmpty()) throw new Error(`视图 ${rect.key} 裁切失败`);
    return { key: rect.key, dataUrl: cropped.toDataURL(), width: rect.width, height: rect.height };
  });
  return { ok: true, parts };
}
