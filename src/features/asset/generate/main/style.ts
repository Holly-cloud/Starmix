import { createHash } from 'node:crypto';
import { getDatabase } from '../../../../platform/core/db';
import type { ProjectAssetStyle } from '../../contract';
import { composeAssetStyle, isAssetStyleConfigured, normalizeAssetStyle } from './style-core.mjs';

export function assetStyleHash(value: unknown): string {
  const profile = normalizeAssetStyle(value);
  // 尚未选画风也保留已填写的剧情约束，所有改动都能使并发编辑失效。
  return JSON.stringify(profile) === JSON.stringify(normalizeAssetStyle())
    ? ''
    : createHash('sha256').update(JSON.stringify(profile)).digest('hex');
}

export function getProjectAssetStyle(projectId: string): ProjectAssetStyle {
  const row = getDatabase()
    .prepare('SELECT style_json, style_hash FROM project_asset_styles WHERE project_id = ?')
    .get(projectId) as { style_json: string; style_hash: string } | undefined;
  const profile = normalizeAssetStyle(row ? JSON.parse(row.style_json) : undefined);
  return {
    profile,
    hash: row?.style_hash ?? '',
    configured: isAssetStyleConfigured(profile),
    prompt: composeAssetStyle(profile),
  };
}

export function updateProjectAssetStyle(projectId: string, value: unknown, expectedHash: string): ProjectAssetStyle {
  const profile = normalizeAssetStyle(value);
  if (profile.medium === 'custom' && !profile.visual) throw new Error('自定义画风需要填写统一美术细节');

  const db = getDatabase();
  const exists = db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId);
  if (!exists) throw new Error('项目不存在');

  const hash = assetStyleHash(profile);
  const run = db.transaction(() => {
    const row = db
      .prepare('SELECT style_hash FROM project_asset_styles WHERE project_id = ?')
      .get(projectId) as { style_hash: string } | undefined;
    if ((row?.style_hash ?? '') !== expectedHash) throw new Error('项目风格已被修改，请重新载入后核对');
    db.prepare(
      `INSERT INTO project_asset_styles (project_id, style_json, style_hash, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         style_json = excluded.style_json,
         style_hash = excluded.style_hash,
         updated_at = excluded.updated_at`,
    ).run(projectId, JSON.stringify(profile), hash, Date.now());
  });
  run();
  return getProjectAssetStyle(projectId);
}

/** 人工核对只更新风格认可，不掩盖文字改动，也不改写生成任务的原始记录。 */
export function confirmAssetImageStyle(imageId: string, expectedHash: string): void {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT a.project_id FROM asset_images i
         JOIN asset_versions v ON v.id = i.asset_version_id
         JOIN assets a ON a.id = v.asset_id
        WHERE i.id = ?`,
    )
    .get(imageId) as { project_id: string } | undefined;
  if (!row) throw new Error('参考图不存在');
  const style = getProjectAssetStyle(row.project_id);
  if (!style.configured || style.hash !== expectedHash) throw new Error('全局风格已变化或尚未确定，请重新核对');
  db.prepare('UPDATE asset_images SET asset_style_hash = ? WHERE id = ?').run(style.hash, imageId);
}
