import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AiCanvasInlineMediaInput, AiCanvasInlineMediaResult } from '../../../platform/contract';
import { mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';

const MAX_INLINE_MEDIA_BYTES = 64 * 1024 * 1024;

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
};

/** 目录名只接受画布文档 id 的形态；任何路径分隔符或相对片段都不放行。 */
function safeProjectId(projectId: string): string {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(projectId) || projectId === '.' || projectId === '..') {
    throw new Error('画布项目标识不合法');
  }
  return projectId;
}

function extensionOf(mimeType: string): string {
  const extension = EXTENSION_BY_MIME[mimeType.trim().toLowerCase()];
  if (!extension) throw new Error(`不支持的内联媒体类型：${mimeType}`);
  return extension;
}

/**
 * 把画布里还留在内存中的媒体（粘贴、拖入、上传）写进媒体目录。
 * 文件名用内容摘要，同一份内容重复保存不会产生第二份文件。
 */
export async function saveAiCanvasInlineMedia(input: AiCanvasInlineMediaInput): Promise<AiCanvasInlineMediaResult> {
  const projectId = safeProjectId(input.projectId);
  const extension = extensionOf(input.mimeType);
  const bytes = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
  if (bytes.byteLength === 0) throw new Error('内联媒体内容为空');
  if (bytes.byteLength > MAX_INLINE_MEDIA_BYTES) throw new Error('内联媒体超过允许的大小上限');

  const digest = createHash('sha256').update(bytes).digest('hex');
  if (input.digest && input.digest !== digest) throw new Error('内联媒体内容校验不一致');

  const relative = path.posix.join('ai-canvas', projectId, 'assets', `${digest}${extension}`);
  const absolute = path.join(mediaRoot(), ...relative.split('/'));
  if (!existsSync(absolute)) {
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, bytes);
  }
  return { filePath: relative, fileUrl: toMediaUrl(relative) };
}

/** 一次性清空旧画布时清掉画布媒体根；普通删除仍按单份画布处理。 */
export function clearAiCanvasMedia(): void {
  rmSync(path.join(mediaRoot(), 'ai-canvas'), { recursive: true, force: true });
}
