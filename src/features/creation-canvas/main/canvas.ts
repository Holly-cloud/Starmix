import { existsSync } from 'node:fs';
import path from 'node:path';
import type { CreationCanvasAssetOption } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';
import { loadConfig } from '../../../platform/config/config';
import type { Provider } from '../../../platform/config/config';
import { loadSecrets } from '../../../platform/config/secrets';

function ensureProject(projectId: string): void {
  if (!getDatabase().prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) throw new Error('项目不存在');
}

function fileExists(relative: string | null): boolean {
  if (!relative) return false;
  const root = path.resolve(mediaRoot());
  const full = path.resolve(root, relative);
  const rel = path.relative(root, full);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) && !path.isAbsolute(rel) && existsSync(full);
}

export function listCreationCanvasAssets(projectId: string): CreationCanvasAssetOption[] {
  ensureProject(projectId);
  const rows = getDatabase().prepare(`SELECT i.id AS image_id, a.id AS asset_id, v.id AS version_id,
                                            a.name, a.asset_type, v.label AS version_label, i.file_path
                                       FROM assets a JOIN asset_versions v ON v.id = COALESCE(a.active_version_id, (SELECT v2.id FROM asset_versions v2 WHERE v2.asset_id = a.id ORDER BY v2.seq DESC LIMIT 1))
                                       JOIN asset_images i ON i.asset_version_id = v.id
                                      WHERE a.project_id = ? ORDER BY a.name, i.is_primary DESC, i.created_at`).all(projectId) as Array<{ image_id: string; asset_id: string; version_id: string; name: string; asset_type: CreationCanvasAssetOption['assetType']; version_label: string; file_path: string }>;
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.version_id) || !fileExists(row.file_path)) return [];
    seen.add(row.version_id);
    return [{ id: row.image_id, assetId: row.asset_id, versionId: row.version_id, imageId: row.image_id, name: row.name, assetType: row.asset_type, versionLabel: row.version_label, imageUrl: toMediaUrl(row.file_path), filePath: row.file_path }];
  });
}

/** 资产节点换图用的全集：同一资产所有造型的图片，主图与当前造型优先。 */
export function listCreationCanvasAssetImages(assetId: string): CreationCanvasAssetOption[] {
  const db = getDatabase();
  const asset = db.prepare('SELECT id, name, asset_type, active_version_id FROM assets WHERE id = ?').get(assetId) as
    | { id: string; name: string; asset_type: CreationCanvasAssetOption['assetType']; active_version_id: string | null }
    | undefined;
  if (!asset) throw new Error('资产不存在');
  const activeVersionId = asset.active_version_id
    ?? (db.prepare('SELECT id FROM asset_versions WHERE asset_id = ? ORDER BY seq DESC LIMIT 1').get(assetId) as { id: string } | undefined)?.id
    ?? '';
  const rows = db.prepare(`SELECT i.id AS image_id, v.id AS version_id, v.label AS version_label, i.file_path
                              FROM asset_versions v JOIN asset_images i ON i.asset_version_id = v.id
                             WHERE v.asset_id = ?
                             ORDER BY i.is_primary DESC, CASE WHEN v.id = ? THEN 0 ELSE 1 END, v.seq DESC, i.created_at`)
    .all(assetId, activeVersionId) as Array<{ image_id: string; version_id: string; version_label: string; file_path: string }>;
  return rows.flatMap((row) => (fileExists(row.file_path)
    ? [{ id: row.image_id, assetId: asset.id, versionId: row.version_id, imageId: row.image_id, name: asset.name, assetType: asset.asset_type, versionLabel: row.version_label, imageUrl: toMediaUrl(row.file_path), filePath: row.file_path }]
    : []));
}

export function imageProvider(providerId: string | null): { provider: Provider; apiKey: string } {
  const config = loadConfig();
  const provider = (providerId ? config.providers.find((item) => item.id === providerId) : config.providers.find((item) => item.kind === 'image')) as Provider | undefined;
  if (!provider) throw new Error('还没有图像服务。打开「设置 → 模型服务」添加图像服务');
  if (provider.kind !== 'image') throw new Error('选择的服务不是图像服务');
  const apiKey = loadSecrets()[provider.id] ?? '';
  if (!apiKey) throw new Error(`「${provider.name}」还没有填 API Key`);
  return { provider, apiKey };
}

export function videoProvider(providerId: string | null): { provider: Provider; apiKey: string } {
  const config = loadConfig();
  const provider = (providerId ? config.providers.find((item) => item.id === providerId) : config.providers.find((item) => item.id === config.videoProviderId) ?? config.providers.find((item) => item.kind === 'video')) as Provider | undefined;
  if (!provider || provider.kind !== 'video') throw new Error('还没有视频服务。打开「设置 → 模型服务」添加并选择视频服务');
  const apiKey = loadSecrets()[provider.id] ?? '';
  if ((provider.params.videoBackend ?? 'api') !== 'comfy' && !apiKey) throw new Error(`「${provider.name}」还没有填 API Key`);
  return { provider, apiKey };
}
