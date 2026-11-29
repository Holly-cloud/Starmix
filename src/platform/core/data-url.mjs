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

export function imageMimeType(filePath) {
  const match = /\.[^.\\/]+$/.exec(String(filePath ?? '').toLowerCase());
  return MIME_BY_EXTENSION[match?.[0] ?? ''] ?? 'application/octet-stream';
}

export function imageDataUrl(filePath, bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return `data:${imageMimeType(filePath)};base64,${buffer.toString('base64')}`;
}
