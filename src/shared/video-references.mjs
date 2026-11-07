const ROLE_ORDER = { subject: 0, scene: 1, prop: 2 };

/**
 * 从一段里的全部图片记录中，为每个绑定的资产版本选一张参考图。
 * 主图优先；主图文件失效时，调用方应先过滤掉失效文件再传入这里。
 */
export function chooseReferenceImages(rows) {
  return chooseReferenceRows(rows).map((row) => row.file);
}

/**
 * 按角色、场景、道具排序，并为每个资产版本保留一条记录。
 * 调用方可以用返回记录里的 id 做生成前的选择确认。
 */
export function chooseReferenceRows(rows) {
  const sorted = [...rows].sort((left, right) => {
    const role = (ROLE_ORDER[left.role] ?? 9) - (ROLE_ORDER[right.role] ?? 9);
    if (role !== 0) return role;
    const shot = Number(left.firstShot ?? 0) - Number(right.firstShot ?? 0);
    if (shot !== 0) return shot;
    const primary = Number(right.isPrimary ?? 0) - Number(left.isPrimary ?? 0);
    if (primary !== 0) return primary;
    const created = Number(left.createdAt ?? 0) - Number(right.createdAt ?? 0);
    if (created !== 0) return created;
    return String(left.id ?? '').localeCompare(String(right.id ?? ''));
  });

  const seenVersions = new Set();
  const result = [];
  for (const row of sorted) {
    const versionId = String(row.assetVersionId ?? '');
    const file = String(row.file ?? '').trim();
    if (!versionId || !file || seenVersions.has(versionId)) continue;
    seenVersions.add(versionId);
    result.push(row);
  }
  return result;
}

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
