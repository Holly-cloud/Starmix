import { app } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { CreationCanvasNodeKind } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';

type NodeRow = { kind: CreationCanvasNodeKind; data_json: string };

function jsonOf(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** 只允许媒体根目录里的真实文件，防止节点参数把路径带到别处 */
function mediaFile(relative: string): string {
  const root = path.resolve(mediaRoot());
  const full = path.resolve(root, relative);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error('文件路径不合法');
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new Error('文件不存在或不可读取');
  }
  return full;
}

function safeBaseName(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Windows 不允许文件名以点或空格结尾
    .replace(/[. ]+$/g, '');
  const base = [...(cleaned || fallback)].slice(0, 80).join('');
  return base || fallback;
}

/** 不覆盖已有文件：重名时依次加 (1)、(2)… */
function uniqueTarget(dir: string, base: string, ext: string): string {
  let target = path.join(dir, `${base}${ext}`);
  let index = 1;
  while (existsSync(target)) {
    target = path.join(dir, `${base} (${index})${ext}`);
    index += 1;
  }
  return target;
}

function sourceOf(projectId: string, canvasId: string, nodeId: string, row: NodeRow): string {
  const db = getDatabase();
  const data = jsonOf(row.data_json);

  if (row.kind === 'asset_image') {
    if (typeof data.imageId !== 'string') throw new Error('资产图片节点缺少图片标识');
    const image = db
      .prepare(
        `SELECT i.file_path FROM asset_images i
           JOIN asset_versions v ON v.id = i.asset_version_id
           JOIN assets a ON a.id = v.asset_id
          WHERE i.id = ? AND a.project_id = ?`,
      )
      .get(data.imageId, projectId) as { file_path: string } | undefined;
    if (!image) throw new Error('资产图片不属于当前项目');
    return mediaFile(image.file_path);
  }

  if (row.kind === 'local_image') {
    if (typeof data.filePath !== 'string') throw new Error('本地图片缺少文件路径');
    const inputRoot = path.resolve(mediaRoot(), 'creation-canvas', canvasId, 'inputs');
    const full = mediaFile(data.filePath);
    const rel = path.relative(inputRoot, full);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error('本地图片不在当前画布目录中');
    }
    return full;
  }

  const selectedRunId = typeof data.selectedRunId === 'string' ? data.selectedRunId : null;
  const run = (
    selectedRunId
      ? db
          .prepare(
            'SELECT file_path, status FROM creation_canvas_runs WHERE id = ? AND canvas_id = ? AND node_id = ?',
          )
          .get(selectedRunId, canvasId, nodeId)
      : db
          .prepare(
            "SELECT file_path, status FROM creation_canvas_runs WHERE canvas_id = ? AND node_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
          )
          .get(canvasId, nodeId)
  ) as { file_path: string | null; status: string } | undefined;
  if (!run || run.status !== 'succeeded' || !run.file_path) {
    throw new Error('这个节点还没有可下载的生成结果');
  }
  const outputRoot = path.resolve(mediaRoot(), 'creation-canvas', canvasId, 'outputs');
  const full = mediaFile(run.file_path);
  const rel = path.relative(outputRoot, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error('生成结果不在当前画布目录中');
  }
  return full;
}

/**
 * 把节点选中的结果复制到系统下载文件夹。
 *
 * 只读取数据库里的节点与运行记录，不接受渲染进程传绝对路径；
 * 目标重名时自动加序号，不覆盖用户已有文件。
 */
export async function downloadCreationCanvasNode(
  projectId: string,
  canvasId: string,
  nodeId: string,
): Promise<string> {
  const db = getDatabase();
  const canvas = db
    .prepare('SELECT id FROM creation_canvases WHERE id = ? AND project_id = ?')
    .get(canvasId, projectId) as { id: string } | undefined;
  if (!canvas) throw new Error('画布不存在');

  const row = db
    .prepare('SELECT kind, data_json FROM creation_canvas_nodes WHERE id = ? AND canvas_id = ?')
    .get(nodeId, canvasId) as NodeRow | undefined;
  if (!row) throw new Error('节点不在当前画布中');

  const source = sourceOf(projectId, canvasId, nodeId, row);
  const data = jsonOf(row.data_json);
  const fallback = row.kind === 'video' ? '视频' : '图片';
  const base = safeBaseName(typeof data.title === 'string' ? data.title : '', fallback);
  const ext = path.extname(source);

  const root = path.resolve(app.getPath('downloads'));
  await mkdir(root, { recursive: true });
  const target = uniqueTarget(root, base, ext);
  await copyFile(source, target);
  return target;
}
