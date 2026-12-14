import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  CanvasMissingAssetVersionView,
  CanvasReferenceGroupView,
  CanvasReferenceImageView,
  CanvasReferencePreview,
  ShotAssetRole,
} from '../../../../platform/contract';
import { mediaRoot, toMediaUrl } from '../../../../platform/core/media-paths';
import { getDatabase } from '../../../../platform/core/db';
import { chooseReferenceRows } from '../prompt/video-references.mjs';
import { BOUND_ASSET_VERSIONS_SQL, REFERENCE_ROWS_SQL } from '../../../../../db/lib/queries/shots.mjs';
import { loadSegment } from './board';

export interface ReferenceRow {
  staleReason: string | null;
  id: string;
  assetId: string;
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
  description: string | null;
  /** 这张图的形象描述（模型看过图后写的）；空串表示还没生成 */
  brief: string;
  role: ShotAssetRole;
  filePath: string;
  file: string;
  roleRank: number;
  firstShot: number;
  isPrimary: number;
  createdAt: number;
  available: boolean;
}

interface ReferenceDbRow {
  stale_reason: string | null;
  id: string;
  asset_id: string;
  asset_version_id: string;
  asset_name: string;
  version_label: string;
  version_description: string | null;
  visual_brief: string;
  file_path: string;
  role_rank: number;
  first_shot: number;
  is_primary: number;
  created_at: number;
}

const REFERENCE_ROLES: ShotAssetRole[] = ['subject', 'scene', 'prop'];

interface BoundAssetVersionDbRow {
  asset_version_id: string;
  asset_name: string;
  version_label: string;
  role_rank: number;
  first_shot: number;
  image_count: number;
}

function skippedAssetVersionIdsOf(segmentId: string): Set<string> {
  const rows = getDatabase()
    .prepare('SELECT asset_version_id FROM segment_reference_skips WHERE segment_id = ?')
    .all(segmentId) as { asset_version_id: string }[];
  return new Set(rows.map((row) => row.asset_version_id));
}

/** 绑定了、但该资产版本一张图都没有的造型；按是否被设为暂不绑定分成两组 */
function ungeneratedAssetVersionsOf(segmentId: string): {
  missing: CanvasMissingAssetVersionView[];
  skipped: CanvasMissingAssetVersionView[];
} {
  const rows = getDatabase()
    .prepare(BOUND_ASSET_VERSIONS_SQL)
    .all(segmentId) as BoundAssetVersionDbRow[];
  const skippedIds = skippedAssetVersionIdsOf(segmentId);
  const missing: CanvasMissingAssetVersionView[] = [];
  const skipped: CanvasMissingAssetVersionView[] = [];
  for (const row of rows) {
    if (Number(row.image_count) > 0) continue;
    const roleRank = Math.max(0, Math.min(2, Number(row.role_rank)));
    const view: CanvasMissingAssetVersionView = {
      assetVersionId: row.asset_version_id,
      assetName: row.asset_name,
      versionLabel: row.version_label,
      role: REFERENCE_ROLES[roleRank],
      firstShot: Number(row.first_shot ?? 0),
    };
    (skippedIds.has(view.assetVersionId) ? skipped : missing).push(view);
  }
  return { missing, skipped };
}

export function confirmedReferenceSelectionOf(segmentId: string): string[] | null {
  const row = getDatabase()
    .prepare('SELECT selection_json FROM segment_reference_selections WHERE segment_id = ?')
    .get(segmentId) as { selection_json: string } | undefined;
  if (!row) return null;
  try {
    const value: unknown = JSON.parse(row.selection_json);
    if (Array.isArray(value) && value.every((id) => typeof id === 'string')) return [...new Set(value)];
  } catch {
    // 损坏的确认记录按未确认处理，避免阻塞整段生成。
  }
  return null;
}

export function referenceRowsOf(segmentId: string): ReferenceRow[] {
  const rows = getDatabase()
    .prepare(
      REFERENCE_ROWS_SQL,
    )
    .all(segmentId) as ReferenceDbRow[];

  const root = mediaRoot();
  return rows.map((row) => {
    const file = path.resolve(root, row.file_path);
    const roleRank = Math.max(0, Math.min(2, Number(row.role_rank)));
    return {
      id: row.id,
      assetId: row.asset_id,
      assetVersionId: row.asset_version_id,
      staleReason: row.stale_reason,
      assetName: row.asset_name,
      versionLabel: row.version_label,
       description: row.version_description,
      brief: row.visual_brief ?? '',
      role: REFERENCE_ROLES[roleRank],
      filePath: row.file_path,
      file,
      roleRank,
      firstShot: Number(row.first_shot ?? 0),
      isPrimary: Number(row.is_primary ?? 0),
      createdAt: Number(row.created_at ?? 0),
      available: existsSync(file),
    };
  });
}

export function referencePreviewOf(segmentId: string): CanvasReferencePreview {
  const rows = referenceRowsOf(segmentId);
  const validRows = rows.filter((row) => row.available);
  const confirmed = confirmedReferenceSelectionOf(segmentId);
  const defaultRows = chooseReferenceRows(validRows);
  const selectedIds = new Set(confirmed ?? defaultRows.map((row) => row.id));
  const grouped = new Map<string, {
    assetVersionId: string;
    assetName: string;
    versionLabel: string;
    role: ShotAssetRole;
    roleRank: number;
    firstShot: number;
    images: CanvasReferenceImageView[];
  }>();

  for (const row of rows) {
    let group = grouped.get(row.assetVersionId);
    if (!group) {
      group = {
        assetVersionId: row.assetVersionId,
        assetName: row.assetName,
        versionLabel: row.versionLabel,
        role: row.role,
        roleRank: row.roleRank,
        firstShot: row.firstShot,
        images: [],
      };
      grouped.set(row.assetVersionId, group);
    }
    group.images.push({
      id: row.id,
      stale: Boolean(row.staleReason),
      brief: row.brief,
      staleReason: row.staleReason,
      assetVersionId: row.assetVersionId,
      assetName: row.assetName,
      versionLabel: row.versionLabel,
      role: row.role,
      url: row.available ? toMediaUrl(row.filePath) : null,
      filePath: row.filePath,
      available: row.available,
      isPrimary: row.isPrimary === 1,
      createdAt: row.createdAt,
       selected: selectedIds.has(row.id) && row.available,
    });
  }

  const groups = [...grouped.values()]
    .sort((left, right) => left.roleRank - right.roleRank || left.firstShot - right.firstShot || left.assetName.localeCompare(right.assetName))
    .map<CanvasReferenceGroupView>((group) => {
      group.images.sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary) || left.createdAt - right.createdAt || left.id.localeCompare(right.id));
      return {
        assetVersionId: group.assetVersionId,
        assetName: group.assetName,
        versionLabel: group.versionLabel,
        role: group.role,
        firstShot: group.firstShot,
        selectedImageId: group.images.find((image) => image.selected)?.id ?? null,
        images: group.images,
      };
    });

  const ungenerated = ungeneratedAssetVersionsOf(segmentId);

  return {
    segmentId,
    groups,
    defaultImageIds: defaultRows.map((row) => row.id),
    selectedImageIds: groups.flatMap((group) => (group.selectedImageId ? [group.selectedImageId] : [])),
    selectionConfirmed: confirmed !== null,
    missingVersions: ungenerated.missing,
    skippedVersions: ungenerated.skipped,
  };
}

/**
 * 这一段该用哪些参考图。
 *
 * 来源：段内镜头绑定的资产版本 → 它们的图（有主图用主图）。
 * 每个绑定的资产版本取一张图：主图优先，主图文件失效时回退到该资产最早的有效图。
 * 顺序按「角色 → 场景 → 道具」排；不再限制整个段落只能带三张。
 */
export function selectedReferenceRowsOf(segmentId: string, selectedImageIds?: readonly string[]): ReferenceRow[] {
  const rows = referenceRowsOf(segmentId);
  const selected = selectedImageIds === undefined ? confirmedReferenceSelectionOf(segmentId) : selectedImageIds;
  if (selected === null || selected === undefined) {
    return chooseReferenceRows(rows.filter((row) => row.available)) as unknown as ReferenceRow[];
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const selectedRows: ReferenceRow[] = [];
  const selectedVersions = new Set<string>();
  for (const id of new Set(selected)) {
    const row = byId.get(id);
    if (!row) throw new Error('参考图选择已过期，请重新打开预览后再生成');
    if (!row.available) throw new Error(`参考图文件不存在：${row.filePath}`);
    if (selectedVersions.has(row.assetVersionId)) throw new Error('同一资产版本只能选择一张参考图');
    selectedVersions.add(row.assetVersionId);
    selectedRows.push(row);
  }
  return chooseReferenceRows(selectedRows) as unknown as ReferenceRow[];
}

export function saveSegmentReferenceSelection(segmentId: string, selectedImageIds: string[]): CanvasReferencePreview {
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');

  const rows = referenceRowsOf(segmentId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const selectedVersions = new Set<string>();
  const uniqueIds = [...new Set(selectedImageIds)];
  for (const id of uniqueIds) {
    const row = byId.get(id);
    if (!row) throw new Error('参考图选择已过期，请重新打开预览后再保存');
    if (!row.available) throw new Error(`参考图文件不存在：${row.filePath}`);
    if (selectedVersions.has(row.assetVersionId)) throw new Error('同一资产版本只能选择一张参考图');
    selectedVersions.add(row.assetVersionId);
  }

  getDatabase()
    .prepare(
      `INSERT INTO segment_reference_selections (segment_id, selection_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(segment_id) DO UPDATE SET selection_json = excluded.selection_json, updated_at = excluded.updated_at`,
    )
    .run(segmentId, JSON.stringify(uniqueIds), Date.now());
  return referencePreviewOf(segmentId);
}

export function setSegmentReferenceSkip(
  segmentId: string,
  assetVersionId: string,
  skipped: boolean,
): CanvasReferencePreview {
  const segment = getDatabase().prepare('SELECT id FROM segments WHERE id = ?').get(segmentId);
  if (!segment) throw new Error('这个段落不存在');

  // 只有确实绑定到本段、而且一张图都没有的版本才可以跳过；
  // 已经出过图的版本从预览里正常选图，不存在「暂不绑定」这回事。
  const bound = getDatabase()
    .prepare(BOUND_ASSET_VERSIONS_SQL)
    .all(segmentId) as BoundAssetVersionDbRow[];
  const row = bound.find((item) => item.asset_version_id === assetVersionId);
  if (!row) throw new Error('这个资产没有绑定到当前段落');
  if (Number(row.image_count) > 0) throw new Error('这个资产已经生成过参考图，不需要暂不绑定');

  const db = getDatabase();
  if (skipped) {
    db.prepare(
      `INSERT INTO segment_reference_skips (segment_id, asset_version_id, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(segment_id, asset_version_id) DO NOTHING`,
    ).run(segmentId, assetVersionId, Date.now());
  } else {
    db.prepare('DELETE FROM segment_reference_skips WHERE segment_id = ? AND asset_version_id = ?')
      .run(segmentId, assetVersionId);
  }
  return referencePreviewOf(segmentId);
}

/** 只给界面看一段会发出去的提示词，不花 token */
export function previewSegmentReferences(segmentId: string): CanvasReferencePreview {
  if (!loadSegment(segmentId)) throw new Error('这个段落不存在');
  return referencePreviewOf(segmentId);
}
