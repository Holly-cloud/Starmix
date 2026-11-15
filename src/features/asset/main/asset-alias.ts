// 资产别名：同一个事物在剧本里的不同叫法。
//
// 别名只影响「按名字找资产」这件事，不参与造型指纹：改名/加别名不会让旧视频变黄。
// 唯一性按「项目 + 资产类型」判断，与 assets 的 UNIQUE(project_id, asset_type, canonical_key) 对齐：
// 同名不同类（角色「苏柚」和场景「苏柚」）允许并存，解析时由调用方带类型收窄。

import type { AssetType } from '../../../platform/contract';
import { canonicalKey } from '../../../../db/lib/hash.mjs';
import { getDatabase } from '../../../platform/core/db';
import type Database from 'better-sqlite3';

/** 别名长度上限：名字本身限 30，别名不该更长 */
const MAX_ALIAS_CHARS = 30;

/**
 * 永远不自动写进资产库的泛称/代词。
 * 一次误判会把以后所有剧本里的「他」都绑到同一个角色，代价远大于缺失。
 */
const GENERIC_NAMES = new Set([
  '他', '她', '它', '他们', '她们', '它们', '他/她', '对方', '有人', '某人',
  '大家', '众人', '所有人', '全部人', '人群', '路人', '旁人',
  '男主', '女主', '男配', '女配', '主角', '配角', '老师', '老板',
].map((name) => canonicalKey(name)));

export interface AliasAsset {
  id: string;
  name: string;
  type: AssetType;
  aliases: string[];
}

export interface AliasHit {
  assetId: string;
  name: string;
  type: AssetType;
}

/** segments.missing_assets 同类：坏数据按空数组处理，不让资产页崩 */
export function parseAliases(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  }
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

/** 去空白、限长；空串与超长一律视为不合法 */
export function normalizeAlias(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  if (!name || name.length > MAX_ALIAS_CHARS) return null;
  return canonicalKey(name) ? name : null;
}

export function isGenericName(name: string): boolean {
  return GENERIC_NAMES.has(canonicalKey(name));
}

/** 项目内全部资产的别名视图；一次读库，后续纯内存判断 */
export function listAliasAssets(projectId: string): AliasAsset[] {
  const rows = getDatabase()
    .prepare('SELECT id, name, asset_type, aliases FROM assets WHERE project_id = ?')
    .all(projectId) as Array<{ id: string; name: string; asset_type: AssetType; aliases: string }>;
  return rows.map((row) => ({ id: row.id, name: row.name, type: row.asset_type, aliases: parseAliases(row.aliases) }));
}

/**
 * canonical → 命中列表。
 * 同一个资产的名字和别名可能归一成同一个键，这里按 assetId 去重。
 */
export function buildAliasIndex(assets: AliasAsset[]): Map<string, AliasHit[]> {
  const index = new Map<string, AliasHit[]>();
  const push = (key: string, hit: AliasHit): void => {
    if (!key) return;
    const list = index.get(key) ?? [];
    if (!list.some((item) => item.assetId === hit.assetId)) list.push(hit);
    index.set(key, list);
  };
  for (const asset of assets) {
    const hit: AliasHit = { assetId: asset.id, name: asset.name, type: asset.type };
    push(canonicalKey(asset.name), hit);
    for (const alias of asset.aliases) push(canonicalKey(alias), hit);
  }
  return index;
}

/** 多义不猜：没有类型收窄时，命中两个以上资产就当没找到 */
export function resolveAlias(index: Map<string, AliasHit[]>, name: string, type?: AssetType | null): AliasHit | null {
  const key = canonicalKey(name);
  if (!key) return null;
  const hits = index.get(key) ?? [];
  const wanted = type ? hits.filter((hit) => hit.type === type) : hits;
  return wanted.length === 1 ? wanted[0] : null;
}

/** 这个名字（含别名）在项目里是否已经有主；用于判断缺失提醒还要不要保留 */
export function hasAliasHit(index: Map<string, AliasHit[]>, name: string): boolean {
  const key = canonicalKey(name);
  return Boolean(key) && (index.get(key)?.length ?? 0) > 0;
}

/** 同项目、同类型下，这个名字是否已经属于别的资产（含资产本名） */
export function findAliasConflict(
  index: Map<string, AliasHit[]>,
  assetId: string,
  assetType: AssetType,
  alias: string,
): AliasHit | null {
  const key = canonicalKey(alias);
  if (!key) return null;
  return (index.get(key) ?? []).find((hit) => hit.assetId !== assetId && hit.type === assetType) ?? null;
}

function readAsset(assetId: string): { projectId: string; type: AssetType; name: string; aliases: string[] } {
  const row = getDatabase()
    .prepare('SELECT project_id, asset_type, name, aliases FROM assets WHERE id = ?')
    .get(assetId) as { project_id: string; asset_type: AssetType; name: string; aliases: string } | undefined;
  if (!row) throw new Error('这个资产不存在');
  return { projectId: row.project_id, type: row.asset_type, name: row.name, aliases: parseAliases(row.aliases) };
}

/** 手工添加别名（资产详情页）：与资产名/其他资产的别名冲突时直接报错 */
export function addAssetAlias(assetId: string, raw: unknown): void {
  const asset = readAsset(assetId);
  const alias = normalizeAlias(raw);
  if (!alias) throw new Error('别名不能为空，且不超过 30 字');
  if (canonicalKey(alias) === canonicalKey(asset.name)) return;
  const index = buildAliasIndex(listAliasAssets(asset.projectId));
  const conflict = findAliasConflict(index, assetId, asset.type, alias);
  if (conflict) throw new Error(`「${alias}」已经属于资产「${conflict.name}」`);
  if (asset.aliases.some((item) => canonicalKey(item) === canonicalKey(alias))) return;
  const next = [...asset.aliases, alias];
  getDatabase()
    .prepare('UPDATE assets SET aliases = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(next), Date.now(), assetId);
}

export function removeAssetAlias(assetId: string, raw: unknown): void {
  const asset = readAsset(assetId);
  const key = canonicalKey(normalizeAlias(raw) ?? '');
  if (!key) return;
  const next = asset.aliases.filter((item) => canonicalKey(item) !== key);
  if (next.length === asset.aliases.length) return;
  getDatabase()
    .prepare('UPDATE assets SET aliases = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(next), Date.now(), assetId);
}

/**
 * 拆镜落库事务内追加别名。
 * 调用方（检查层）已经做过冲突与泛称校验；这里只负责合并与去重，保证与分镜同生共死。
 */
export function appendAliasInTransaction(
  db: Database.Database,
  assetId: string,
  alias: string,
  now: number,
): void {
  const row = db.prepare('SELECT aliases FROM assets WHERE id = ?').get(assetId) as { aliases: string } | undefined;
  if (!row) return;
  const existing = parseAliases(row.aliases);
  const key = canonicalKey(alias);
  if (!key || existing.some((item) => canonicalKey(item) === key)) return;
  db.prepare('UPDATE assets SET aliases = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify([...existing, alias]),
    now,
    assetId,
  );
}
