// 文件扩展名 → MIME，以及把图片字节拼成 data URL。
// 放在 platform/core：视频后端与参考图预览都只依赖这段编码，不依赖任何业务域。

const MIME_BY_EXTENSION = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

const AUDIO_MIME_BY_EXTENSION = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
};

function extOf(filePath) {
  return /\.[^.\\/]+$/.exec(String(filePath ?? '').toLowerCase())?.[0] ?? '';
}

export function imageMimeType(filePath) {
  return MIME_BY_EXTENSION[extOf(filePath)] ?? 'application/octet-stream';
}

export function audioMimeType(filePath) {
  return AUDIO_MIME_BY_EXTENSION[extOf(filePath)] ?? 'application/octet-stream';
}

function toDataUrl(mime, bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

export function imageDataUrl(filePath, bytes) {
  return toDataUrl(imageMimeType(filePath), bytes);
}

export function audioDataUrl(filePath, bytes) {
  return toDataUrl(audioMimeType(filePath), bytes);
}

/** 已经知道 MIME 时直接用；上传前压过图的情况走这条 */
export function dataUrlOf(mime, bytes) {
  return toDataUrl(mime, bytes);
}
