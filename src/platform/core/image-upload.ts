// 上传前压图：9 张 2K 原图直接 base64 会把请求撑到 20MB+。
//
// Electron 的 nativeImage 只能在主进程用，这里动态取——
// 纯 Node 的自检脚本 import 这个模块时不会因为缺少 electron 直接崩。

import { dataUrlOf, imageDataUrl } from './data-url.mjs';

const MAX_EDGE = 1280;
const MAX_BYTES = 900_000;
const JPEG_QUALITY = 82;

type NativeImage = {
  createFromBuffer(buffer: Buffer): {
    isEmpty(): boolean;
    getSize(): { width: number; height: number };
    resize(options: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): {
      toJPEG(quality: number): Buffer;
    };
  };
};

let cached: NativeImage | null | undefined;

async function loadNativeImage(): Promise<NativeImage | null> {
  if (cached !== undefined) return cached;
  try {
    const electron = (await import('electron')) as unknown as { nativeImage?: NativeImage };
    cached = electron.nativeImage ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

/**
 * 返回可直接进请求体的 data URL。
 * 小图原样编码；大图缩到最长边 1280 转 JPEG；任何一步失败都退回原图，不让上传因为“优化”而失败。
 */
export async function imageUploadDataUrl(filePath: string, bytes: Buffer): Promise<string> {
  const nativeImage = await loadNativeImage();
  if (!nativeImage) return imageDataUrl(filePath, bytes);
  try {
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return imageDataUrl(filePath, bytes);
    const { width, height } = image.getSize();
    const longest = Math.max(width, height);
    if (longest <= MAX_EDGE && bytes.length <= MAX_BYTES) return imageDataUrl(filePath, bytes);
    const scale = MAX_EDGE / longest;
    const resized = image.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      quality: 'good',
    });
    const jpeg = resized.toJPEG(JPEG_QUALITY);
    if (!jpeg.length) return imageDataUrl(filePath, bytes);
    return dataUrlOf('image/jpeg', jpeg);
  } catch {
    return imageDataUrl(filePath, bytes);
  }
}
