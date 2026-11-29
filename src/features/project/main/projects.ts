// 项目的增删改。
//
// 没有项目就没有一切：集、资产、分镜、成片都是它的下级。
// 所以这里的删除不是「删一行」，而是「把一个项目的全部痕迹收干净」——
// 数据库靠 ON DELETE CASCADE，媒体文件（定妆图、视频）落在磁盘上，
// 必须按归属目录一起删，否则用户的素材库里会留下一堆再也认不出的孤儿文件。

import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectSummary } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';
import { cancelCreationCanvasRunsForProject } from '../../creation-canvas';

const MAX_NAME = 40;
const DURATIONS = [15, 20, 30];
const ASPECTS = ['16:9', '9:16', '1:1'];

function cleanName(value: string): string {
  const name = value.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('项目名不能为空');
  if (name.length > MAX_NAME) throw new Error(`项目名最多 ${MAX_NAME} 个字`);
  return name;
}

function cleanDefaults(durationTarget: number, aspectRatio: string): { duration: number; aspect: string } {
  if (!DURATIONS.includes(durationTarget)) throw new Error('段长只能是 15、20 或 30 秒');
  if (!ASPECTS.includes(aspectRatio)) throw new Error('画幅只能是 16:9、9:16 或 1:1');
  return { duration: durationTarget, aspect: aspectRatio };
}

function summaryOf(id: string): ProjectSummary {
  const row = getDatabase()
    .prepare(
      `SELECT p.id, p.name, p.created_at, p.updated_at, p.duration_default, p.aspect_default,
              (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
              (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count
         FROM projects p WHERE p.id = ?`,
    )
    .get(id) as
    | {
        id: string;
        name: string;
        created_at: number;
        updated_at: number;
        duration_default: number;
        aspect_default: string;
        episode_count: number;
        asset_count: number;
      }
    | undefined;
  if (!row) throw new Error('项目不存在');
  return {
    id: row.id,
    name: row.name,
    episodeCount: row.episode_count,
    assetCount: row.asset_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    defaults: { durationTarget: row.duration_default, aspectRatio: row.aspect_default },
  };
}

export function createProject(input: {
  name: string;
  durationTarget: number;
  aspectRatio: string;
}): ProjectSummary {
  const name = cleanName(input.name);
  const { duration, aspect } = cleanDefaults(input.durationTarget, input.aspectRatio);
  const now = Date.now();
  const id = `prj_${randomUUID()}`;

  getDatabase()
    .prepare(
      `INSERT INTO projects (id, name, created_at, updated_at, duration_default, aspect_default)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, name, now, now, duration, aspect);

  return summaryOf(id);
}

export function renameProject(id: string, name: string): ProjectSummary {
  const next = cleanName(name);
  const result = getDatabase()
    .prepare('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?')
    .run(next, Date.now(), id);
  if (result.changes === 0) throw new Error('项目不存在');
  return summaryOf(id);
}

/** 改项目默认值：只影响之后导入新建的集，不改动已有集 */
export function updateProjectDefaults(
  id: string,
  input: { durationTarget: number; aspectRatio: string },
): ProjectSummary {
  const { duration, aspect } = cleanDefaults(input.durationTarget, input.aspectRatio);
  const result = getDatabase()
    .prepare('UPDATE projects SET duration_default = ?, aspect_default = ?, updated_at = ? WHERE id = ?')
    .run(duration, aspect, Date.now(), id);
  if (result.changes === 0) throw new Error('项目不存在');
  return summaryOf(id);
}

export interface ProjectDeleteResult {
  episodes: number;
  assets: number;
  /** 删掉的媒体文件数；目录里的文件被别的程序占着时会少于应有的数量 */
  files: number;
  /** 删不掉的目录（Windows 上通常是资源管理器或杀毒正打开着某个文件） */
  stuck: number;
}

/**
 * 删除项目：先记下媒体归属，再删数据库（级联到集/资产/分镜/成片），最后清磁盘。
 * 顺序不能反——先删库就再也查不到这些目录属于谁了。
 */
export async function deleteProject(id: string): Promise<ProjectDeleteResult> {
  const db = getDatabase();
  const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
  if (!project) throw new Error('项目不存在');

  await cancelCreationCanvasRunsForProject(id);

  const episodeIds = (
    db.prepare('SELECT id FROM episodes WHERE project_id = ?').all(id) as Array<{ id: string }>
  ).map((row) => row.id);
  const assetIds = (
    db.prepare('SELECT id FROM assets WHERE project_id = ?').all(id) as Array<{ id: string }>
  ).map((row) => row.id);
  const creationCanvasIds = (
    db.prepare('SELECT id FROM creation_canvases WHERE project_id = ?').all(id) as Array<{ id: string }>
  ).map((row) => row.id);

  db.prepare('DELETE FROM projects WHERE id = ?').run(id);

  const root = mediaRoot();
  const dirs = [
    ...assetIds.map((assetId) => path.join(root, 'assets', assetId)),
    ...episodeIds.map((episodeId) => path.join(root, 'outputs', episodeId)),
    ...creationCanvasIds.map((canvasId) => path.join(root, 'creation-canvas', canvasId)),
  ].filter((dir) => existsSync(dir));

  let files = 0;
  let stuck = 0;
  for (const dir of dirs) {
    try {
      // 先数一遍，好让界面能说「清掉 N 个文件」，而不是含糊的「已清理」
      files += countFiles(dir);
      await rm(dir, { recursive: true, force: true });
    } catch {
      stuck += 1;
    }
  }

  return { episodes: episodeIds.length, assets: assetIds.length, files, stuck };
}

function countFiles(dir: string): number {
  // 目录不深（一层还是两层），手写遍历比引依赖划算
  const stack = [dir];
  let total = 0;
  while (stack.length > 0) {
    const current = stack.pop() as string;
    const entries = readdirSafe(current);
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(path.join(current, entry.name));
      else total += 1;
    }
  }
  return total;
}

function readdirSafe(dir: string): Array<{ name: string; isDirectory: () => boolean }> {
  try {
    // 这里只用来计数，读不到就当空，不让统计失败拖住删除
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
