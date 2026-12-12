// 资产档案仓库：资产、造型版本、参考图、别名与媒体文件的唯一读写入口。
// 生成域只通过 AssetCatalogPort 调用这里，不直接访问资产表。

import { BrowserWindow, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { getDatabase } from '../../../../platform/core/db';
import type { ScriptSource } from '../../../../platform/contract';
import { mediaRoot, toMediaUrl } from '../../../../platform/core/media-paths';
import { notifyAssetImagesChanged } from '../../../../platform/core/asset-image-events';
import { assetVersionHash, canonicalKey } from '../../../../../db/lib/hash.mjs';
import type {
  AssetDetail,
  AssetImageView,
  AssetListItem,
  AssetType,
  AssetVersionFacts,
  AssetVersionView,
  BriefSubject,
} from '../../contract';
import { listAliasAssets, parseAliases } from './alias';

const TYPES: AssetType[] = ['character', 'prop', 'scene'];

interface AssetRow {
  id: string;
  asset_type: AssetType;
  name: string;
  aliases: string;
  description: string;
  is_group: number;
  origin_episode_id: string | null;
  active_version_id: string | null;
  version_count: number;
  image_count: number;
  cover_path: string | null;
  is_locked: number | null;
  stale: number;
}

const LIST_SQL = `
  SELECT a.id, a.asset_type, a.name, a.aliases, a.description, a.is_group, a.origin_episode_id, a.active_version_id,
         (SELECT COUNT(*) FROM asset_versions v WHERE v.asset_id = a.id) AS version_count,
         (SELECT COUNT(*) FROM asset_images i
            JOIN asset_versions v ON v.id = i.asset_version_id
           WHERE v.asset_id = a.id) AS image_count,
         (SELECT i.file_path FROM asset_images i
            JOIN asset_versions v ON v.id = i.asset_version_id
           WHERE v.asset_id = a.id
           ORDER BY (v.id = a.active_version_id) DESC, i.is_primary DESC, i.created_at DESC
           LIMIT 1) AS cover_path,
         (SELECT v.is_locked FROM asset_versions v WHERE v.id = a.active_version_id) AS is_locked,
         EXISTS(SELECT 1 FROM v_stale_assets s WHERE s.asset_id = a.id) AS stale
  FROM assets a
`;

function mapListRow(row: AssetRow): AssetListItem {
  return {
    id: row.id,
    type: row.asset_type,
    name: row.name,
    aliases: parseAliases(row.aliases),
    description: row.description,
    isGroup: row.is_group === 1,
    versionCount: row.version_count,
    imageCount: row.image_count,
    isLocked: row.is_locked === 1,
    stale: row.stale === 1,
    originEpisodeId: row.origin_episode_id,
    coverUrl: row.cover_path ? toMediaUrl(row.cover_path) : null,
  };
}

export function listAssets(projectId: string): AssetListItem[] {
  const rows = getDatabase()
    .prepare(
      `${LIST_SQL} WHERE a.project_id = ?
       ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, a.name`,
    )
    .all(projectId) as AssetRow[];
  return rows.map(mapListRow);
}

export function getEpisodeProjectId(episodeId: string): string | null {
  const row = getDatabase().prepare('SELECT project_id FROM episodes WHERE id = ?').get(episodeId) as
    | { project_id: string }
    | undefined;
  return row?.project_id ?? null;
}

export function getAssetProjectId(assetId: string): string | null {
  const row = getDatabase().prepare('SELECT project_id FROM assets WHERE id = ?').get(assetId) as
    | { project_id: string }
    | undefined;
  return row?.project_id ?? null;
}

/** 把分镜点名、但资产库里还不存在的名字筛出来；分镜侧只负责提供名字。 */
export function filterMissingAssets(projectId: string, names: string[]): string[] {
  const existing = new Set(
    listAliasAssets(projectId).flatMap((item) => [
      canonicalKey(item.name),
      ...item.aliases.map((alias) => canonicalKey(alias)),
    ]),
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const key = canonicalKey(name);
    if (!key || existing.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * 资产详情。项目风格哈希由生成域传入，资产仓库不反向查询风格表。
 */
export function getAssetDetail(assetId: string, projectStyleHash = ''): AssetDetail | null {
  const db = getDatabase();
  const row = db.prepare(`${LIST_SQL} WHERE a.id = ?`).get(assetId) as AssetRow | undefined;
  if (!row) return null;

  const meta = db
    .prepare('SELECT source_quote, prompt_version, updated_at, setting_note FROM assets WHERE id = ?')
    .get(assetId) as { source_quote: string | null; prompt_version: string | null; updated_at: number; setting_note: string };

  const versions = db
    .prepare(
      `SELECT v.id, v.label, v.seq, v.description, v.gen_prompt, v.content_hash, v.is_locked, v.prompt_version,
              (SELECT COUNT(*) FROM asset_images i WHERE i.asset_version_id = v.id) AS image_count,
              (SELECT COUNT(*) FROM v_stale_images s WHERE s.asset_version_id = v.id) AS stale_images
       FROM asset_versions v WHERE v.asset_id = ? ORDER BY v.seq`,
    )
    .all(assetId) as Array<{
    id: string;
    label: string;
    seq: number;
    description: string;
    gen_prompt: string | null;
    content_hash: string;
    is_locked: number;
    prompt_version: string | null;
    image_count: number;
    stale_images: number;
  }>;

  // 主图永远排第一（右键设主图靠这条生效）；并列时当前造型优先，再按生成时间
  const images = db
    .prepare(
      `SELECT i.id, i.asset_version_id, v.label AS version_label, i.role, i.view_label, i.file_path, i.is_primary, i.created_at, i.visual_brief,
              i.asset_style_hash,
              EXISTS(SELECT 1 FROM v_stale_images s WHERE s.image_id = i.id) AS stale
       FROM asset_images i
       JOIN asset_versions v ON v.id = i.asset_version_id
       WHERE v.asset_id = ?
       ORDER BY i.is_primary DESC, (i.asset_version_id = ?) DESC, i.created_at`,
    )
    .all(assetId, row.active_version_id) as Array<{
    id: string;
    asset_version_id: string;
    version_label: string;
    asset_style_hash: string | null;
    stale: number;
    role: string;
    view_label: string;
    file_path: string;
    is_primary: number;
    created_at: number;
    visual_brief: string;
  }>;

  return {
    ...mapListRow(row),
    sourceQuote: meta.source_quote,
    promptVersion: meta.prompt_version,
    settingNote: meta.setting_note ?? '',
    activeVersionId: row.active_version_id,
    updatedAt: meta.updated_at,
    versions: versions.map<AssetVersionView>((version) => ({
      id: version.id,
      label: version.label,
      seq: version.seq,
      description: version.description,
      genPrompt: version.gen_prompt,
      contentHash: version.content_hash,
      isLocked: version.is_locked === 1,
      promptVersion: version.prompt_version,
      imageCount: version.image_count,
      staleImages: version.stale_images,
    })),
    images: images.map<AssetImageView>((image) => ({
      id: image.id,
      stale: image.stale === 1,
      brief: image.visual_brief ?? '',
      styleStatus: !projectStyleHash
        ? 'unconfigured'
        : image.asset_style_hash === null
          ? 'unverified'
          : image.asset_style_hash === projectStyleHash
            ? 'current'
            : 'changed',
      versionId: image.asset_version_id,
      versionLabel: image.version_label,
      role: image.role,
      viewLabel: image.view_label ?? '',
      url: toMediaUrl(image.file_path),
      filePath: image.file_path,
      isPrimary: image.is_primary === 1,
      createdAt: image.created_at,
    })),
  };
}

/** 生成域需要的造型事实：资产、原文、同类资产与当前提示词一次取齐。 */
export function getVersionFacts(versionId: string): AssetVersionFacts | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT v.id, v.label, v.description, v.gen_prompt, v.content_hash, v.prompt_version,
              a.id AS asset_id, a.name, a.asset_type, a.project_id, a.origin_episode_id, a.source_quote, a.source_kind
         FROM asset_versions v JOIN assets a ON a.id = v.asset_id
        WHERE v.id = ?`,
    )
    .get(versionId) as
    | {
        id: string;
        label: string;
        description: string;
        gen_prompt: string | null;
        content_hash: string;
        prompt_version: string | null;
        asset_id: string;
        name: string;
        asset_type: AssetType;
        project_id: string;
        origin_episode_id: string | null;
        source_quote: string | null;
        source_kind: ScriptSource;
      }
    | undefined;
  if (!row) return null;

  const episode = row.origin_episode_id
    ? (db.prepare('SELECT title, screenplay_text, script_text FROM episodes WHERE id = ? AND project_id = ?').get(
        row.origin_episode_id,
        row.project_id,
      ) as { title: string; screenplay_text: string; script_text: string } | undefined)
    : undefined;

  const peers = db
    .prepare(
      `SELECT a.id, a.name, v.label, v.description, v.gen_prompt AS genPrompt
         FROM assets a JOIN asset_versions v ON v.id = a.active_version_id
        WHERE a.project_id = ? AND a.asset_type = ? AND a.id <> ?
        ORDER BY (a.origin_episode_id IS ?) DESC, a.name, a.id LIMIT 6`,
    )
    .all(row.project_id, row.asset_type, row.asset_id, row.origin_episode_id) as Array<{
    id: string;
    name: string;
    label: string;
    description: string;
    genPrompt: string | null;
  }>;

  return {
    id: row.id,
    assetId: row.asset_id,
    projectId: row.project_id,
    name: row.name,
    type: row.asset_type,
    label: row.label,
    description: row.description,
    genPrompt: row.gen_prompt,
    contentHash: row.content_hash,
    originEpisodeId: row.origin_episode_id,
    sourceQuote: row.source_quote,
    promptVersion: row.prompt_version,
    episodeTitle: episode?.title ?? null,
    // 按资产实际来源取依据；旧资产没有剧本稿时回退到小说原文。
    scriptText:
      row.source_kind === 'novel'
        ? (episode?.script_text ?? '')
        : (episode?.screenplay_text ?? '').trim()
          ? (episode?.screenplay_text ?? '')
          : (episode?.script_text ?? ''),
    peers: peers.map((peer) => ({
      id: peer.id,
      name: peer.name,
      label: peer.label,
      description: peer.description,
      genPrompt: peer.genPrompt,
    })),
  };
}

interface CreateAssetInput {
  projectId: string;
  episodeId: string;
  type: AssetType;
  name: string;
  description: string;
  isGroup?: boolean;
  sourceQuote?: string | null;
  genPrompt?: string | null;
  promptVersion?: string | null;
  sourceKind?: ScriptSource;
  sourceScriptHash?: string | null;
}

export function insertAsset(input: CreateAssetInput): string {
  const db = getDatabase();
  const now = Date.now();
  const assetId = `ast_${randomUUID()}`;
  const versionId = `av_${randomUUID()}`;
  const hash = assetVersionHash({ description: input.description, gen_prompt: input.genPrompt ?? null });

  db.prepare(
    `INSERT INTO assets (id, project_id, origin_episode_id, asset_type, name, canonical_key, description,
                         source_quote, active_version_id, source_kind, source_script_hash, prompt_version, is_group,
                         created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    assetId,
    input.projectId,
    input.episodeId,
    input.type,
    input.name,
    canonicalKey(input.name),
    input.description,
    input.sourceQuote ?? null,
    // 先留空：active_version_id 有触发器校验归属，此时造型还没插入
    null,
    input.sourceKind ?? 'screenplay',
    input.sourceScriptHash ?? null,
    input.promptVersion ?? null,
    input.type === 'character' && input.isGroup === true ? 1 : 0,
    now,
    now,
  );

  db.prepare(
    `INSERT INTO asset_versions (id, asset_id, label, seq, description, gen_prompt, content_hash,
                                 is_locked, locked_at, prompt_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(versionId, assetId, '常态', 1, input.description, input.genPrompt ?? null, hash, 0, null, input.promptVersion ?? null, now, now);

  db.prepare('UPDATE assets SET active_version_id = ? WHERE id = ?').run(versionId, assetId);

  return assetId;
}

export function createAsset(input: {
  projectId: string;
  episodeId: string;
  type: AssetType;
  name: string;
  description: string;
  isGroup?: boolean;
}): string {
  const name = input.name.trim();
  const description = input.description.trim();
  if (!name) throw new Error('资产名称不能为空');
  if (!TYPES.includes(input.type)) throw new Error('资产类型不合法');
  if (!description) throw new Error('资产描述不能为空');

  const episode = getDatabase()
    .prepare('SELECT script_hash FROM episodes WHERE id = ?')
    .get(input.episodeId) as { script_hash: string | null } | undefined;

  try {
    return insertAsset({
      ...input,
      name,
      description,
      sourceQuote: null,
      genPrompt: null,
      promptVersion: null,
      sourceKind: 'novel',
      sourceScriptHash: episode?.script_hash ?? null,
    });
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw new Error(`已经有同名${input.type === 'character' ? '角色' : '资产'}「${name}」`);
    throw error;
  }
}

export function renameAsset(assetId: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('资产名称不能为空');
  try {
    getDatabase()
      .prepare('UPDATE assets SET name = ?, canonical_key = ?, updated_at = ? WHERE id = ?')
      .run(trimmed, canonicalKey(trimmed), Date.now(), assetId);
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw new Error(`已经有同名资产「${trimmed}」`);
    throw error;
  }
}

/**
 * 资产的「用户补充设定」：人告诉模型这个资产到底是什么。
 * 只用于让模型认东西（生成形象描述时一并给它），不参与内容指纹，不会把图标黄。
 */
export function saveAssetSettingNote(assetId: string, text: string): void {
  const note = String(text ?? '').trim();
  if (note.length > 2000) throw new Error('用户补充设定最多 2000 字');
  const result = getDatabase()
    .prepare('UPDATE assets SET setting_note = ?, updated_at = ? WHERE id = ?')
    .run(note, Date.now(), assetId);
  if (result.changes === 0) throw new Error('这个资产不存在');
}

/** 手写或清空某张图的形象描述；清空后视频提示词就不再带这一句 */
export function saveImageBrief(imageId: string, text: string, modelLabel?: string): void {
  const brief = String(text ?? '').trim();
  if (brief.length > 400) throw new Error('形象描述最多 400 字');
  const db = getDatabase();
  const result =
    modelLabel === undefined
      ? db
          .prepare('UPDATE asset_images SET visual_brief = ?, visual_brief_at = ? WHERE id = ?')
          .run(brief, brief ? Date.now() : null, imageId)
      : db
          .prepare(
            'UPDATE asset_images SET visual_brief = ?, visual_brief_model = ?, visual_brief_at = ? WHERE id = ?',
          )
          .run(brief, brief ? modelLabel : null, brief ? Date.now() : null, imageId);
  if (result.changes === 0) throw new Error('这张参考图不存在');
}

/**
 * H3 转化时模型看图后写的逐图描述。
 * 只作下次转化的参考文本，不直接进提示词；换图后随图片一起删除。
 */
export function saveImageH3Brief(imageId: string, text: string, modelLabel?: string): void {
  const brief = String(text ?? '').trim();
  if (brief.length > 800) throw new Error('参考图描述最多 800 字');
  const db = getDatabase();
  const result = db
    .prepare('UPDATE asset_images SET h3_brief = ?, h3_brief_model = ?, h3_brief_at = ? WHERE id = ?')
    .run(brief, brief ? modelLabel ?? null : null, brief ? Date.now() : null, imageId);
  if (result.changes === 0) throw new Error('这张参考图不存在');
}

/** 批量取 H3 参考图描述；没有的不会出现在结果里 */
export function h3BriefsOf(imageIds: string[]): Record<string, string> {
  const ids = [...new Set(imageIds.filter((id) => typeof id === 'string' && id))];
  if (ids.length === 0) return {};
  const rows = getDatabase()
    .prepare(`SELECT id, h3_brief FROM asset_images WHERE id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids) as Array<{ id: string; h3_brief: string | null }>;
  const out: Record<string, string> = {};
  for (const row of rows) {
    const brief = String(row.h3_brief ?? '').trim();
    if (brief) out[row.id] = brief;
  }
  return out;
}

/** 生成形象描述要的上下文；不存在时直接报错，别让模型对着一张空图瞎猜 */
export function briefSubjectOf(imageId: string): BriefSubject {
  const row = getDatabase()
    .prepare(
      `SELECT i.id, i.file_path, a.id AS asset_id, a.name, a.asset_type, a.description, a.setting_note,
              av.description AS version_description
         FROM asset_images i
         JOIN asset_versions av ON av.id = i.asset_version_id
         JOIN assets a ON a.id = av.asset_id
        WHERE i.id = ?`,
    )
    .get(imageId) as
    | {
        id: string;
        file_path: string;
        asset_id: string;
        name: string;
        asset_type: AssetType;
        description: string;
        setting_note: string;
        version_description: string;
      }
    | undefined;
  if (!row) throw new Error('这张参考图不存在');
  return {
    imageId: row.id,
    assetId: row.asset_id,
    assetName: row.name,
    assetType: row.asset_type,
    assetDescription: row.description ?? '',
    versionDescription: row.version_description ?? '',
    settingNote: row.setting_note ?? '',
    file: path.resolve(mediaRoot(), row.file_path),
  };
}

export function deleteAsset(assetId: string): void {
  const db = getDatabase();
  const images = db
    .prepare(
      `SELECT i.file_path FROM asset_images i JOIN asset_versions v ON v.id = i.asset_version_id WHERE v.asset_id = ?`,
    )
    .all(assetId) as Array<{ file_path: string }>;

  try {
    db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
  } catch (error) {
    if (String(error).includes('FOREIGN KEY')) {
      throw new Error('这个资产已经被分镜引用，先在分镜里解绑再删');
    }
    throw error;
  }

  notifyAssetImagesChanged(assetId);
  for (const image of images) {
    void rm(path.join(mediaRoot(), image.file_path), { force: true });
  }
}

export function createAssetVersion(assetId: string, label: string): string {
  const db = getDatabase();
  const asset = db.prepare('SELECT id FROM assets WHERE id = ?').get(assetId) as { id: string } | undefined;
  if (!asset) throw new Error('资产不存在');

  const base = db
    .prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM asset_versions WHERE asset_id = ?`)
    .get(assetId) as { seq: number };
  const active = db
    .prepare(
      `SELECT description, gen_prompt FROM asset_versions
       WHERE asset_id = ? ORDER BY (id = (SELECT active_version_id FROM assets WHERE id = ?)) DESC, seq LIMIT 1`,
    )
    .get(assetId, assetId) as { description: string; gen_prompt: string | null } | undefined;

  const versionId = `av_${randomUUID()}`;
  const seq = Number(base.seq) + 1;
  const description = active?.description ?? '';
  const genPrompt = active?.gen_prompt ?? null;
  const now = Date.now();

  db.prepare(
    `INSERT INTO asset_versions (id, asset_id, label, seq, description, gen_prompt, content_hash,
                                 is_locked, locked_at, prompt_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`,
  ).run(
    versionId,
    assetId,
    label.trim() || `造型 ${seq}`,
    seq,
    description,
    genPrompt,
    assetVersionHash({ description, gen_prompt: genPrompt }),
    now,
    now,
  );

  return versionId;
}

/** 只改事实字段；genPrompt 由生成域经 saveVersionVisualPrompt 写入。 */
export function updateAssetVersionFacts(
  versionId: string,
  input: { label?: string; description?: string; isLocked?: boolean },
): void {
  const db = getDatabase();
  const row = db
    .prepare('SELECT asset_id, label, description, gen_prompt, four_view_prompt, is_locked, locked_at FROM asset_versions WHERE id = ?')
    .get(versionId) as
    | {
        asset_id: string;
        label: string;
        description: string;
        gen_prompt: string | null;
        four_view_prompt: string | null;
        is_locked: number;
        locked_at: number | null;
      }
    | undefined;
  if (!row) throw new Error('这个造型不存在');

  const label = (input.label ?? row.label).trim();
  if (!label) throw new Error('造型名称不能为空');
  const description = (input.description ?? row.description).trim();
  if (!description) throw new Error('描述不能为空');
  const isLocked = input.isLocked ?? row.is_locked === 1;
  const now = Date.now();

  db.prepare(
    `UPDATE asset_versions
        SET label = ?, description = ?, content_hash = ?, four_view_prompt = ?, is_locked = ?, locked_at = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    label,
    description,
    assetVersionHash({ description, gen_prompt: row.gen_prompt }),
    description === row.description ? row.four_view_prompt : null,
    isLocked ? 1 : 0,
    isLocked ? (row.locked_at ?? now) : null,
    now,
    versionId,
  );

  db.prepare('UPDATE assets SET updated_at = ? WHERE id = ?').run(now, row.asset_id);
  notifyAssetImagesChanged(row.asset_id);
}

/** 生成域写视觉提示词；内容和版本哈希一起更新。 */
export function saveVersionVisualPrompt(versionId: string, text: string | null): void {
  const db = getDatabase();
  const row = db.prepare('SELECT asset_id, description FROM asset_versions WHERE id = ?').get(versionId) as
    | { asset_id: string; description: string }
    | undefined;
  if (!row) throw new Error('这个造型不存在');

  const genPrompt = text?.trim() ? text.trim() : null;
  const now = Date.now();
  db.prepare(
    `UPDATE asset_versions SET gen_prompt = ?, four_view_prompt = NULL, content_hash = ?, updated_at = ? WHERE id = ?`,
  ).run(genPrompt, assetVersionHash({ description: row.description, gen_prompt: genPrompt }), now, versionId);
  db.prepare('UPDATE assets SET updated_at = ? WHERE id = ?').run(now, row.asset_id);
}

/** 四视图文本是派生缓存：只由生成域读写，设定一改由上面两处清空。 */
export function getFourViewPrompt(versionId: string): string | null {
  const row = getDatabase()
    .prepare('SELECT four_view_prompt FROM asset_versions WHERE id = ?')
    .get(versionId) as { four_view_prompt: string | null } | undefined;
  return row?.four_view_prompt?.trim() ? row.four_view_prompt.trim() : null;
}

export function saveFourViewPrompt(versionId: string, text: string | null): void {
  const value = text?.trim() ? text.trim() : null;
  const result = getDatabase()
    .prepare('UPDATE asset_versions SET four_view_prompt = ?, updated_at = ? WHERE id = ?')
    .run(value, Date.now(), versionId);
  if (!result.changes) throw new Error('这个造型不存在');
}

export function deleteAssetVersion(versionId: string): void {
  const db = getDatabase();
  const row = db.prepare('SELECT asset_id FROM asset_versions WHERE id = ?').get(versionId) as
    | { asset_id: string }
    | undefined;
  if (!row) return;

  const count = db.prepare('SELECT COUNT(*) AS n FROM asset_versions WHERE asset_id = ?').get(row.asset_id) as { n: number };
  if (count.n <= 1) throw new Error('至少要留一个造型');

  const images = db
    .prepare('SELECT file_path FROM asset_images WHERE asset_version_id = ?')
    .all(versionId) as Array<{ file_path: string }>;

  try {
    db.prepare('DELETE FROM asset_versions WHERE id = ?').run(versionId);
  } catch (error) {
    if (String(error).includes('FOREIGN KEY')) throw new Error('这个造型已经被分镜引用，先在分镜里解绑');
    throw error;
  }

  notifyAssetImagesChanged(row.asset_id);
  for (const image of images) {
    void rm(path.join(mediaRoot(), image.file_path), { force: true });
  }
}

export function setActiveAssetVersion(assetId: string, versionId: string): void {
  getDatabase()
    .prepare('UPDATE assets SET active_version_id = ?, updated_at = ? WHERE id = ?')
    .run(versionId, Date.now(), assetId);
  notifyAssetImagesChanged(assetId);
}

export async function addAssetImages(versionId: string): Promise<number> {
  const db = getDatabase();
  const version = db
    .prepare(`SELECT v.id, v.asset_id, v.content_hash FROM asset_versions v WHERE v.id = ?`)
    .get(versionId) as { id: string; asset_id: string; content_hash: string } | undefined;
  if (!version) throw new Error('这个造型不存在');

  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const picked = await dialog.showOpenDialog(parent, {
    title: '选择参考图',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (picked.canceled || picked.filePaths.length === 0) return 0;

  const dir = path.join(mediaRoot(), 'assets', version.asset_id);
  await mkdir(dir, { recursive: true });

  const hasPrimary = (
    db.prepare('SELECT COUNT(*) AS n FROM asset_images WHERE asset_version_id = ? AND is_primary = 1').get(versionId) as {
      n: number;
    }
  ).n;

  let added = 0;
  for (const [index, source] of picked.filePaths.entries()) {
    const ext = path.extname(source).toLowerCase() || '.png';
    const fileName = `${randomUUID()}${ext}`;
    const absolute = path.join(dir, fileName);
    await copyFile(source, absolute);

    const relative = path.join('assets', version.asset_id, fileName).split(path.sep).join('/');
    db.prepare(
      `INSERT INTO asset_images (id, asset_version_id, role, file_path, source, is_primary,
                                 version_content_hash, job_id, created_at)
       VALUES (?, ?, 'other', ?, 'uploaded', ?, ?, NULL, ?)`,
    ).run(
      `img_${randomUUID()}`,
      versionId,
      relative,
      hasPrimary === 0 && index === 0 ? 1 : 0,
      version.content_hash,
      Date.now(),
    );
    added += 1;
  }
  if (added > 0) notifyAssetImagesChanged(version.asset_id);
  return added;
}

/** 生成域写图片：新生成的图直接成为主图，列表封面与下游参考图都跟着换。 */
export function addGeneratedAssetImage(input: {
  versionId: string;
  role: string;
  filePath: string;
  contentHash: string;
  styleHash: string;
  jobId: string;
}): void {
  const db = getDatabase();
  db.transaction(() => {
    db.prepare('UPDATE asset_images SET is_primary = 0 WHERE asset_version_id = ?').run(input.versionId);
    db.prepare(
      `INSERT INTO asset_images (id, asset_version_id, role, file_path, source, is_primary,
                                 version_content_hash, asset_style_hash, job_id, created_at)
       VALUES (?, ?, ?, ?, 'generated', 1, ?, ?, ?, ?)`,
    ).run(
      `img_${randomUUID()}`,
      input.versionId,
      input.role,
      input.filePath,
      input.contentHash,
      input.styleHash,
      input.jobId,
      Date.now(),
    );
  })();
  const asset = db.prepare('SELECT asset_id FROM asset_versions WHERE id = ?').get(input.versionId) as
    | { asset_id: string }
    | undefined;
  if (asset) notifyAssetImagesChanged(asset.asset_id);
}

/** 四视图整图登记：2×2 板直接作为场景候选与主图。 */
export function addGeneratedSceneView(input: {
  versionId: string;
  contentHash: string;
  styleHash: string;
  jobId: string;
  viewLabel: string;
  role: string;
  filePath: string;
}): void {
  const db = getDatabase();
  const now = Date.now();
  db.transaction(() => {
    db.prepare('UPDATE asset_images SET is_primary = 0 WHERE asset_version_id = ?').run(input.versionId);
    db.prepare(
      `INSERT INTO asset_images (id, asset_version_id, role, view_label, file_path, source, is_primary,
                                 version_content_hash, asset_style_hash, job_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'generated', 1, ?, ?, ?, ?)`,
    ).run(
      `img_${randomUUID()}`,
      input.versionId,
      input.role,
      input.viewLabel,
      input.filePath,
      input.contentHash,
      input.styleHash,
      input.jobId,
      now,
    );
  })();
  const asset = db.prepare('SELECT asset_id FROM asset_versions WHERE id = ?').get(input.versionId) as
    | { asset_id: string }
    | undefined;
  if (asset) notifyAssetImagesChanged(asset.asset_id);
}

/** 复制创作画布的用户选定结果进资产媒体目录，再走现有生成图登记规则。 */
export async function addCanvasImageToVersion(input: {
  versionId: string;
  sourcePath: string;
  jobId: string;
  contentHash: string;
  styleHash: string;
}): Promise<void> {
  const version = getDatabase()
    .prepare('SELECT v.id, v.asset_id FROM asset_versions v WHERE v.id = ?')
    .get(input.versionId) as { id: string; asset_id: string } | undefined;
  if (!version) throw new Error('目标资产版本不存在');
  const source = path.resolve(mediaRoot(), input.sourcePath);
  const root = path.resolve(mediaRoot());
  if (!source.startsWith(`${root}${path.sep}`) || !existsSync(source)) throw new Error('画布图片文件不存在');
  const dir = path.join(root, 'assets', version.asset_id);
  const ext = path.extname(source).toLowerCase() || '.png';
  const fileName = `${randomUUID()}${ext}`;
  await mkdir(dir, { recursive: true });
  const relative = path.join('assets', version.asset_id, fileName).split(path.sep).join('/');
  await copyFile(source, path.join(dir, fileName));
  try {
    addGeneratedAssetImage({
      versionId: version.id,
      role: 'other',
      filePath: relative,
      contentHash: input.contentHash,
      styleHash: input.styleHash,
      jobId: input.jobId,
    });
  } catch (error) {
    await rm(path.join(root, relative), { force: true });
    throw error;
  }
}

export function removeAssetImage(imageId: string): void {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT i.file_path, v.asset_id FROM asset_images i
         JOIN asset_versions v ON v.id = i.asset_version_id WHERE i.id = ?`,
    )
    .get(imageId) as { file_path: string; asset_id: string } | undefined;
  if (!row) return;
  db.prepare('DELETE FROM asset_images WHERE id = ?').run(imageId);
  notifyAssetImagesChanged(row.asset_id);
  void rm(path.join(mediaRoot(), row.file_path), { force: true });
}

export function setPrimaryAssetImage(imageId: string): void {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT i.asset_version_id, v.asset_id FROM asset_images i
         JOIN asset_versions v ON v.id = i.asset_version_id WHERE i.id = ?`,
    )
    .get(imageId) as { asset_version_id: string; asset_id: string } | undefined;
  if (!row) return;
  db.prepare('UPDATE asset_images SET is_primary = 0 WHERE asset_version_id = ?').run(row.asset_version_id);
  db.prepare('UPDATE asset_images SET is_primary = 1 WHERE id = ?').run(imageId);
  notifyAssetImagesChanged(row.asset_id);
}
