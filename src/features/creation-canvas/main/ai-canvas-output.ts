import { BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AiCanvasSaveAssetInput, AiCanvasSaveOutputInput } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';
import { addCanvasImageToVersion, getProjectAssetStyle } from '../../asset';

function sourceFile(input: AiCanvasSaveOutputInput): string | null {
  if (input.filePath) {
    return path.isAbsolute(input.filePath) ? input.filePath : path.join(mediaRoot(), input.filePath);
  }
  const url = input.fileUrl?.trim();
  if (!url) return null;
  if (url.startsWith('starmix-media://local/')) {
    return path.join(mediaRoot(), decodeURIComponent(url.slice('starmix-media://local/'.length)));
  }
  if (url.startsWith('file://')) {
    try {
      return fileURLToPath(url);
    } catch {
      return null;
    }
  }
  return null;
}

/** 把画布生成结果复制进资产媒体目录，登记成目标资产版本的新图。 */
export async function saveAiCanvasImageToAssetVersion(input: AiCanvasSaveAssetInput): Promise<void> {
  const version = getDatabase()
    .prepare('SELECT v.content_hash, a.project_id FROM asset_versions v JOIN assets a ON a.id = v.asset_id WHERE v.id = ?')
    .get(input.versionId) as { content_hash: string; project_id: string } | undefined;
  if (!version) throw new Error('目标资产造型不存在');
  if (version.project_id !== input.projectId) throw new Error('目标资产造型不属于当前项目');
  const source = sourceFile({ suggestedName: '', filePath: input.filePath, fileUrl: input.fileUrl });
  if (!source || !existsSync(source)) throw new Error('生成图片文件不存在');
  const style = getProjectAssetStyle(input.projectId);
  await addCanvasImageToVersion({
    versionId: input.versionId,
    sourcePath: source,
    jobId: `ai-canvas-${randomUUID()}`,
    contentHash: version.content_hash,
    styleHash: style.hash,
  });
}

export async function saveAiCanvasOutput(
  input: AiCanvasSaveOutputInput,
  owner?: BrowserWindow | null,
): Promise<string | null> {
  // 自检需要不弹系统对话框就能验证复制链路；只在 QA 进程里生效。
  const qaDir = process.env['STARMIX_QA'] ? process.env['STARMIX_AI_CANVAS_SAVE_DIR'] : undefined;
  let target: string | null = null;
  if (qaDir) {
    await mkdir(qaDir, { recursive: true });
    target = path.join(path.resolve(qaDir), path.basename(input.suggestedName));
  } else {
    const options = { defaultPath: input.suggestedName };
    const picked = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    target = picked.filePath;
  }

  const source = sourceFile(input);
  if (source && existsSync(source)) {
    await copyFile(source, target);
    return target;
  }
  if (typeof input.textOutput === 'string') {
    await writeFile(target, input.textOutput, 'utf8');
    return target;
  }
  throw new Error('没有可保存的文件');
}
