// 「图」：资产、造型版本、参考图、剧本抽取。
//
// 两个刻意的取舍：
// 1. 资产是项目级的（角色跨集复用），origin_episode_id 只记「从哪一集抽出来」。
// 2. 可编辑的文字在「版本」上，不在资产主描述上。主描述是抽取时的原始依据，留档不改；
//    要改就改当前造型的 description——它一变，图与分镜自然标黄。

import { BrowserWindow, app, dialog } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { getDatabase } from '../core/db';
import { assetVersionHash, canonicalKey } from '../../../db/lib/hash.mjs';
import { renderPrompt, skillForTask } from '../render/skills';
import { chatJson } from '../render/llm';
import type {
  AssetDetail,
  AssetExtractionApplyResult,
  AssetExtractionCandidate,
  AssetExtractionExisting,
  AssetExtractionPreview,
  AssetImageView,
  AssetListItem,
  AssetType,
  AssetVersionView,
  ExtractionResult,
} from '../../shared/contract';

import { assertAssetPromptContext } from './asset-prompt-context';
import { getProjectAssetStyle } from './asset-style';
import { parseAliases } from './asset-alias';

const TYPES: AssetType[] = ['character', 'prop', 'scene'];

export function mediaRoot(): string {
  // 自检必须能指到临时目录，否则会往真实的素材库里灌假图、假视频
  const override = process.env['STARMIX_MEDIA_DIR'];
  if (override) return path.resolve(override);
  return app.isPackaged ? path.join(app.getPath('userData'), 'media') : path.join(app.getAppPath(), 'data', 'media');
}

export function toMediaUrl(filePath: string): string {
  return `starmix-media://local/${filePath.split(path.sep).join('/')}`;
}

function normalizeType(value: unknown): AssetType | null {
  if (typeof value === 'string' && (TYPES as string[]).includes(value)) return value as AssetType;
  if (value === '角色') return 'character';
  if (value === '道具') return 'prop';
  if (value === '场景') return 'scene';
  return null;
}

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

/** segments.missing_assets 存的是 JSON 数组字符串；读坏了按空处理，不影响资产页。 */
function parseMissingNames(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 这一集分镜直接点名、且资产库里确实还没有的资产。
 * 只统计当前启用的分镜套，避免旧套里已经补过的名字反复出现。
 */
export function listMissingAssets(episodeId: string): string[] {
  const db = getDatabase();
  const episode = db.prepare('SELECT project_id FROM episodes WHERE id = ?').get(episodeId) as
    | { project_id: string }
    | undefined;
  if (!episode) throw new Error('这一集不存在');

  const existing = new Set(
    (
      db.prepare('SELECT name, aliases FROM assets WHERE project_id = ?').all(episode.project_id) as Array<{
        name: string;
        aliases: string;
      }>
    ).flatMap((item) => [canonicalKey(item.name), ...parseAliases(item.aliases).map((alias) => canonicalKey(alias))]),
  );
  const rows = db
    .prepare(
      `SELECT s.missing_assets
         FROM segments s
         JOIN segment_sets st ON st.id = s.set_id
        WHERE s.episode_id = ? AND st.is_active = 1
        ORDER BY s.seq`,
    )
    .all(episodeId) as Array<{ missing_assets: string }>;

  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const name of parseMissingNames(row.missing_assets)) {
      const key = canonicalKey(name);
      if (!key || existing.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

export function getAssetDetail(assetId: string): AssetDetail | null {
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

  const images = db
    .prepare(
      `SELECT i.id, i.asset_version_id, v.label AS version_label, i.role, i.file_path, i.is_primary, i.created_at, i.visual_brief,
              i.asset_style_hash, p.asset_style_hash AS project_style_hash,
              EXISTS(SELECT 1 FROM v_stale_images s WHERE s.image_id = i.id) AS stale
       FROM asset_images i
       JOIN asset_versions v ON v.id = i.asset_version_id
       JOIN assets a ON a.id = v.asset_id JOIN projects p ON p.id = a.project_id
       WHERE v.asset_id = ?
       ORDER BY i.is_primary DESC, i.created_at`,
    )
    .all(assetId) as Array<{
    id: string;
    asset_version_id: string;
     version_label: string;
    asset_style_hash: string | null;
    project_style_hash: string;
    stale: number;
    role: string;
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
      styleStatus: !image.project_style_hash ? 'unconfigured' : image.asset_style_hash === null ? 'unverified' : image.asset_style_hash === image.project_style_hash ? 'current' : 'changed',
      versionId: image.asset_version_id,
      versionLabel: image.version_label,
      role: image.role,
      url: toMediaUrl(image.file_path),
      filePath: image.file_path,
      isPrimary: image.is_primary === 1,
      createdAt: image.created_at,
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
  sourceScriptHash?: string | null;
}

function insertAsset(input: CreateAssetInput): string {
  const db = getDatabase();
  const now = Date.now();
  const assetId = `ast_${randomUUID()}`;
  const versionId = `av_${randomUUID()}`;
  const hash = assetVersionHash({ description: input.description, gen_prompt: input.genPrompt ?? null });

  db.prepare(
    `INSERT INTO assets (id, project_id, origin_episode_id, asset_type, name, canonical_key, description,
                         source_quote, active_version_id, source_script_hash, prompt_version, is_group,
                         created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
export function saveImageBrief(imageId: string, text: string): void {
  const brief = String(text ?? '').trim();
  if (brief.length > 400) throw new Error('形象描述最多 400 字');
  const result = getDatabase()
    .prepare('UPDATE asset_images SET visual_brief = ?, visual_brief_at = ? WHERE id = ?')
    .run(brief, brief ? Date.now() : null, imageId);
  if (result.changes === 0) throw new Error('这张参考图不存在');
}

export interface BriefSubject {
  imageId: string;
  assetId: string;
  assetName: string;
  assetType: AssetType;
  /** 资产主描述（抽取时的原始依据） */
  assetDescription: string;
  /** 当前造型的描述 */
  versionDescription: string;
  settingNote: string;
  /** 图片文件的绝对路径 */
  file: string;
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

  for (const image of images) {
    void rm(path.join(mediaRoot(), image.file_path), { force: true });
  }
}

export function createAssetVersion(assetId: string, label: string): string {
  const db = getDatabase();
  const asset = db.prepare('SELECT id FROM assets WHERE id = ?').get(assetId) as { id: string } | undefined;
  if (!asset) throw new Error('资产不存在');

  const base = db
    .prepare(
      `SELECT COALESCE(MAX(seq), 0) AS seq FROM asset_versions WHERE asset_id = ?`,
    )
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

export function updateAssetVersion(
  versionId: string,
  input: { label?: string; description?: string; genPrompt?: string | null; isLocked?: boolean; promptSourceFingerprint?: string },
): void {
  if (input.promptSourceFingerprint !== undefined) assertAssetPromptContext(versionId, input.promptSourceFingerprint);
  const db = getDatabase();
  const row = db
    .prepare('SELECT asset_id, label, description, gen_prompt, is_locked, locked_at FROM asset_versions WHERE id = ?')
    .get(versionId) as
    | {
        asset_id: string;
        label: string;
        description: string;
        gen_prompt: string | null;
        is_locked: number;
        locked_at: number | null;
      }
    | undefined;
  if (!row) throw new Error('这个造型不存在');

  const label = (input.label ?? row.label).trim();
  if (!label) throw new Error('造型名称不能为空');
  const description = (input.description ?? row.description).trim();
  if (!description) throw new Error('描述不能为空');
  const genPrompt = input.genPrompt === undefined ? row.gen_prompt : input.genPrompt;
  const isLocked = input.isLocked ?? row.is_locked === 1;
  const now = Date.now();

  db.prepare(
    `UPDATE asset_versions
        SET label = ?, description = ?, gen_prompt = ?, content_hash = ?, is_locked = ?, locked_at = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    label,
    description,
    genPrompt,
    assetVersionHash({ description, gen_prompt: genPrompt }),
    isLocked ? 1 : 0,
    isLocked ? (row.locked_at ?? now) : null,
    now,
    versionId,
  );

  db.prepare('UPDATE assets SET updated_at = ? WHERE id = ?').run(now, row.asset_id);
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

  for (const image of images) {
    void rm(path.join(mediaRoot(), image.file_path), { force: true });
  }
}

export function setActiveAssetVersion(assetId: string, versionId: string): void {
  getDatabase()
    .prepare('UPDATE assets SET active_version_id = ?, updated_at = ? WHERE id = ?')
    .run(versionId, Date.now(), assetId);
}

export async function addAssetImages(versionId: string): Promise<number> {
  const db = getDatabase();
  const version = db
    .prepare(
      `SELECT v.id, v.asset_id, v.content_hash FROM asset_versions v WHERE v.id = ?`,
    )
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
  return added;
}

export function removeAssetImage(imageId: string): void {
  const db = getDatabase();
  const row = db.prepare('SELECT file_path FROM asset_images WHERE id = ?').get(imageId) as
    | { file_path: string }
    | undefined;
  if (!row) return;
  db.prepare('DELETE FROM asset_images WHERE id = ?').run(imageId);
  void rm(path.join(mediaRoot(), row.file_path), { force: true });
}

export function setPrimaryAssetImage(imageId: string): void {
  const db = getDatabase();
  const row = db.prepare('SELECT asset_version_id FROM asset_images WHERE id = ?').get(imageId) as
    | { asset_version_id: string }
    | undefined;
  if (!row) return;
  db.prepare('UPDATE asset_images SET is_primary = 0 WHERE asset_version_id = ?').run(row.asset_version_id);
  db.prepare('UPDATE asset_images SET is_primary = 1 WHERE id = ?').run(imageId);
}

/** 把模型输出的校验集中在一处：覆盖式提取先预览候选，再决定写入。 */
function normalizeExtractionItems(payload: unknown): {
  candidates: AssetExtractionCandidate[];
  skipped: Array<{ name: string; reason: string }>;
} {
  const list = (payload as { assets?: unknown })?.assets;
  if (!Array.isArray(list)) throw new Error('模型返回里没有 assets 数组');

  const candidates: AssetExtractionCandidate[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const item = raw as Record<string, unknown>;
    const name = String(item?.name ?? '').trim();
    const description = String(item?.description ?? '').trim();
    const type = normalizeType(item?.type);
    const groupFlag = item?.isGroup ?? item?.group;

    if (!type) {
      skipped.push({ name: name || '未命名', reason: '类型不是 character / prop / scene' });
      continue;
    }
    if (!name || name.length > 40) {
      skipped.push({ name: name || '未命名', reason: '名称缺失或过长' });
      continue;
    }
    if (description.length < 8) {
      skipped.push({ name, reason: '描述太短，无法作为出图依据' });
      continue;
    }

    const key = canonicalKey(name);
    if (seen.has(`${type}:${key}`)) {
      skipped.push({ name, reason: '模型重复输出了同一个资产' });
      continue;
    }
    seen.add(`${type}:${key}`);

    candidates.push({
      name,
      type,
      description,
      isGroup: type === 'character' && (groupFlag === true || groupFlag === 'true' || groupFlag === 1),
      sourceQuote: typeof item?.sourceQuote === 'string' ? item.sourceQuote.slice(0, 200) : null,
      genPrompt: typeof item?.genPrompt === 'string' ? item.genPrompt.trim() : null,
    });
  }
  return { candidates, skipped };
}

/** 把模型返回的 JSON 落库。与网络调用分开，便于用固定样本测试解析与去重。 */
export function applyExtraction(
  episodeId: string,
  payload: unknown,
  promptVersion: string,
  targets: string[] = [],
): ExtractionResult {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, project_id, script_hash FROM episodes WHERE id = ?')
    .get(episodeId) as { id: string; project_id: string; script_hash: string | null } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const { candidates, skipped } = normalizeExtractionItems(payload);
  const targetKeys = new Set(targets.map((name) => canonicalKey(name)).filter(Boolean));
  const createdKeys = new Set<string>();
  let created = 0;

  const run = db.transaction(() => {
    for (const candidate of candidates) {
      const key = canonicalKey(candidate.name);
      if (targetKeys.size > 0 && !targetKeys.has(key)) {
        skipped.push({ name: candidate.name, reason: '不在本次定向名单内' });
        continue;
      }

      // 同名或命中已有别名都算「这个资产已经在库里」，不再建第二份
      const sameType = db
        .prepare('SELECT id, name, aliases FROM assets WHERE project_id = ? AND asset_type = ?')
        .all(episode.project_id, candidate.type) as Array<{ id: string; name: string; aliases: string }>;
      const exists = sameType.find(
        (row) =>
          canonicalKey(row.name) === key || parseAliases(row.aliases).some((alias) => canonicalKey(alias) === key),
      );
      if (exists) {
        skipped.push({
          name: candidate.name,
          reason: canonicalKey(exists.name) === key ? '项目里已有同名资产' : `项目里已有资产「${exists.name}」使用这个别名`,
        });
        continue;
      }

      insertAsset({
        projectId: episode.project_id,
        episodeId,
        ...candidate,
        promptVersion,
        sourceScriptHash: episode.script_hash,
      });
      createdKeys.add(key);
      created += 1;
    }
  });

  run();
  return {
    created,
    skipped,
    promptVersion,
    unmatched: targets.filter((name) => !createdKeys.has(canonicalKey(name))),
  };
}

interface PendingExtraction {
  episodeId: string;
  projectId: string;
  scriptHash: string | null;
  promptVersion: string;
  candidates: AssetExtractionCandidate[];
  skipped: Array<{ name: string; reason: string }>;
  createdAt: number;
}

const pendingExtractions = new Map<string, PendingExtraction>();
const PENDING_TTL = 15 * 60_000;

function prunePendingExtractions(): void {
  const cutoff = Date.now() - PENDING_TTL;
  for (const [token, pending] of pendingExtractions) {
    if (pending.createdAt < cutoff) pendingExtractions.delete(token);
  }
}

/** 覆盖式提取第一步：只调用模型并对比现有资产，不写库。 */
export async function previewAssetExtraction(episodeId: string): Promise<AssetExtractionPreview> {
  const { payload, promptVersion, episode } = await requestAssetExtraction(episodeId, []);
  const db = getDatabase();
  const { candidates, skipped } = normalizeExtractionItems(payload);
  prunePendingExtractions();

  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.asset_type, a.is_group, a.origin_episode_id,
              (SELECT COUNT(*) FROM asset_versions v WHERE v.asset_id = a.id) AS version_count,
              (SELECT COUNT(*) FROM asset_images i
                 JOIN asset_versions v ON v.id = i.asset_version_id
                WHERE v.asset_id = a.id) AS image_count,
              EXISTS(SELECT 1 FROM shot_assets sa
                       JOIN asset_versions v ON v.id = sa.asset_version_id
                      WHERE v.asset_id = a.id) AS referenced
         FROM assets a
        WHERE a.project_id = ?
        ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, a.name`,
    )
    .all(episode.project_id) as Array<{
    id: string;
    name: string;
    asset_type: AssetType;
    is_group: number;
    origin_episode_id: string | null;
    version_count: number;
    image_count: number;
    referenced: number;
  }>;

  const candidateKeys = new Set(candidates.map((item) => `${item.type}:${canonicalKey(item.name)}`));
  const existing: AssetExtractionExisting[] = rows.map((row) => ({
    assetId: row.id,
    name: row.name,
    type: row.asset_type,
    isGroup: row.is_group === 1,
    versionCount: row.version_count,
    imageCount: row.image_count,
    originEpisodeId: row.origin_episode_id,
    referenced: row.referenced === 1,
    sameName: candidateKeys.has(`${row.asset_type}:${canonicalKey(row.name)}`),
  }));

  const token = `aex_${randomUUID()}`;
  pendingExtractions.set(token, {
    episodeId,
    projectId: episode.project_id,
    scriptHash: episode.script_hash,
    promptVersion,
    candidates,
    skipped,
    createdAt: Date.now(),
  });

  return { token, promptVersion, candidates, existing, skipped };
}

/** 覆盖式提取第二步：清空未保留的现有资产，再写入新批次。 */
export function applyAssetExtraction(token: string, keepAssetIds: string[]): AssetExtractionApplyResult {
  prunePendingExtractions();
  const pending = pendingExtractions.get(token);
  if (!pending) throw new Error('这次提取已过期，请重新提取');
  if (pending.candidates.length === 0) throw new Error('本次没有提取到可用资产，资产库未改动');

  const db = getDatabase();
  const episode = db.prepare('SELECT id, script_hash FROM episodes WHERE id = ?').get(pending.episodeId) as
    | { id: string; script_hash: string | null }
    | undefined;
  if (!episode) {
    pendingExtractions.delete(token);
    throw new Error('这一集不存在');
  }
  if (episode.script_hash !== pending.scriptHash) throw new Error('剧本已变化，请重新提取后再覆盖');

  const keep = new Set(keepAssetIds.filter((id): id is string => typeof id === 'string'));
  const skipped = [...pending.skipped];
  const rows = db
    .prepare('SELECT id, name, asset_type FROM assets WHERE project_id = ?')
    .all(pending.projectId) as Array<{ id: string; name: string; asset_type: AssetType }>;

  const candidates = pending.candidates.slice();
  const protectedKeys = new Set<string>();
  const toDelete: string[] = [];
  const filesToRemove: string[] = [];
  let created = 0;
  let removed = 0;
  let kept = 0;

  const run = db.transaction(() => {
    for (const row of rows) {
      const key = `${row.asset_type}:${canonicalKey(row.name)}`;
      if (keep.has(row.id)) {
        kept += 1;
        protectedKeys.add(key);
        continue;
      }

      // 用户没有选择保留：无论是否被分镜引用都清空。先解除镜头绑定，再删资产。
      db.prepare(
        `DELETE FROM shot_assets
          WHERE asset_version_id IN (SELECT id FROM asset_versions WHERE asset_id = ?)`,
      ).run(row.id);
      const images = db
        .prepare(
          `SELECT i.file_path FROM asset_images i
             JOIN asset_versions v ON v.id = i.asset_version_id
            WHERE v.asset_id = ?`,
        )
        .all(row.id) as Array<{ file_path: string }>;
      for (const image of images) filesToRemove.push(image.file_path);
      toDelete.push(row.id);
    }

    for (const assetId of toDelete) db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
    removed = toDelete.length;

    for (const candidate of candidates) {
      if (protectedKeys.has(`${candidate.type}:${canonicalKey(candidate.name)}`)) {
        skipped.push({ name: candidate.name, reason: '用户选择保留原资产' });
        continue;
      }
      insertAsset({
        projectId: pending.projectId,
        episodeId: pending.episodeId,
        ...candidate,
        promptVersion: pending.promptVersion,
        sourceScriptHash: episode.script_hash,
      });
      created += 1;
    }
  });

  run();
  pendingExtractions.delete(token);
  for (const filePath of filesToRemove) void rm(path.join(mediaRoot(), filePath), { force: true });
  return { created, removed, kept, skipped };
}

/** 定向名单只收干净的名字：去空白、去重、限长，避免把界面上的脏数据带进提示词。 */
function normalizeExtractionTargets(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    if (!name || name.length > 30) continue;
    const key = canonicalKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 100) break;
  }
  return out;
}

async function requestAssetExtraction(episodeId: string, requestedTargets: string[]): Promise<{
  payload: unknown;
  promptVersion: string;
  targets: string[];
  episode: { id: string; project_id: string; title: string; seq: number; script_hash: string | null };
}> {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, project_id, title, seq, script_text, script_hash FROM episodes WHERE id = ?')
    .get(episodeId) as
    | { id: string; project_id: string; title: string; seq: number; script_text: string; script_hash: string | null }
    | undefined;
  if (!episode) throw new Error('这一集不存在');
  if (!episode.script_text.trim()) throw new Error('这一集还没有剧本，先导入或编写剧本');

  const targets = normalizeExtractionTargets(requestedTargets);
  if (requestedTargets.length > 0 && targets.length === 0) throw new Error('定向提取名单为空或不合法');
  const overwriting = targets.length === 0;
  const skill = skillForTask('asset-extract');
  const existing = overwriting
    ? []
    : (db
        .prepare(
          `SELECT name, asset_type FROM assets WHERE project_id = ?
           ORDER BY CASE asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, name`,
        )
        .all(episode.project_id) as Array<{ name: string; asset_type: AssetType }>);

  const existingText = overwriting
    ? '（本次为覆盖式重新提取，不提供已有资产清单；请按剧本重新列出全部资产）'
    : existing.length === 0
      ? '（还没有任何资产）'
      : existing.map((item) => `- ${item.name}（${item.asset_type === 'character' ? '角色' : item.asset_type === 'prop' ? '道具' : '场景'}）`).join('\n');

  const style = getProjectAssetStyle(episode.project_id);
  const baseUser = renderPrompt(skill.prompt, { existing: existingText, script: episode.script_text, style: style.prompt });
  const user = targets.length
    ? `${baseUser}\n\n## 本次定向提取名单（最高优先级）\n\n只抽取下面这些被分镜指出缺失的资产，name 必须与名单完全一致；名单之外的资产一律不要输出。\n如果某个名字在剧本里找不到足够的可见依据，直接跳过，不要编造。\n\n${targets.map((name) => `- ${name}`).join('\n')}`
    : baseUser;
  const targeted = targets.length
    ? '\n\n【本次定向提取】只输出用户指定名单内的资产，name 必须与名单完全一致；名单外一律不要输出；没有依据时宁可不输出，不得补造。'
    : '';
  const overwrite = overwriting
    ? '\n\n【本次为覆盖式重新提取】不要参考已有资产清单，也不要因为资产库里已有同名资产而省略；请重新输出本集剧本里所有会在画面上出现的资产。'
    : '';

  const payload = await chatJson({
    task: 'asset-extract',
    defaultMaxTokens: 16384,
    system: `${skill.system.trim() || '你是短剧资产抽取器。只输出 JSON 对象，不要解释。'}\n\n【应用统一美术约束】\n${style.prompt}\n此约束优先于技能中固定的画风建议。全局风格不是剧情证据，不得据此补写 description 或 sourceQuote；genPrompt 仅写资产专属可见事实，不固定添加画风。按轮廓、部件关系、材质和可见辨识点展开，不受旧版英文短语或字数模板限制；资料不足不补造事实。${targeted}${overwrite}`,
    user,
  }, {
    onProgress: () => {},
    monitor: { label: '资产抽取', detail: `第 ${episode.seq} 集 · ${episode.title}` },
  });

  return { payload, promptVersion: skill.version, targets, episode };
}

export async function extractAssets(episodeId: string, requestedTargets: string[] = []): Promise<ExtractionResult> {
  const { payload, promptVersion, targets } = await requestAssetExtraction(episodeId, requestedTargets);
  return applyExtraction(episodeId, payload, promptVersion, targets);
}
