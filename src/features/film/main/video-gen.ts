// 「画」：把一段分镜交给视频模型生成一条片子。
//
// 一次一段、一次调用（ADR：段 = 一次交付单元）。模型一次撑不住段长时**不偷偷拆**，
// 直接说清原因——没有 ffmpeg，拆完拼不回去，半成品比不生成更糟。
//
// 走哪套协议由服务的 videoBackend 决定（线上 API / 本地 ComfyUI …），
// 这里只认 VideoBackend 接口，不关心底下是轮询还是 WebSocket。
//
// 落库：outputs（kind='video'，source_hash = 段落 content_hash）+ jobs（video_gen）。

import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  CanvasBoard,
  CanvasOutputView,
  CanvasOutputReferenceView,
  CanvasProgress,
  CanvasReferenceGroupView,
  CanvasMissingAssetVersionView,
  CanvasReferenceImageView,
  CanvasReferencePreview,
  CanvasSeed,
  CanvasSeedAsset,
  CanvasSeedSegment,
  CanvasSegmentView,
  CanvasVideoService,
  CanvasWorkflowSnapshot,
  ShotAssetRole,
} from '../../../platform/contract';
import { buildSegmentPrompt, buildH3Prompt } from './prompt/video.mjs';
import { capsOf, comfyCapsOf, ratioOf } from '../../../platform/video/caps.mjs';
import { mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';
import { loadConfig } from '../../../platform/config/config';
import type { Provider } from '../../../platform/config/config';
import { getDatabase } from '../../../platform/core/db';
import { getProjectAssetStyle } from '../../assets';
import { assertSegmentSnapshotCurrent, loadSplitSnapshot, splitSourceStaleness } from '../../storyboard/read';
import { loadSecrets } from '../../../platform/config/secrets';
import { skillForTask } from '../../../platform/render/skills';
import { durationSetsOf, pickDuration, pickSet, segmentSetsOf } from '../../storyboard/main/store/shots';
import { videoBackendOf } from '../../../platform/video/videobackend-registry';
import type { VideoBackendContext, VideoRequest } from '../../../platform/video/videobackends';
import { chooseReferenceRows } from './prompt/video-references.mjs';
import { assetGridPosition, segmentPosition } from '../../../features/film/main/seed/seed-layout.mjs';
import { BOUND_ASSET_VERSIONS_SQL, REFERENCE_ROWS_SQL } from '../../../../db/lib/queries/shots.mjs';

const CANCEL_MESSAGE = '已取消生成，没有写入任何文件';

/** segmentId → 取消开关。同一段同时只允许一个任务。 */
const running = new Map<string, AbortController>();

interface VideoTarget {
  context: VideoBackendContext;
  service: CanvasVideoService;
  ratio: string;
}

function resolveVideoTarget(aspectRatio: string, providerId: string | null = null): VideoTarget {
  const config = loadConfig();
  // 可以同时存在多个视频服务（本地 ComfyUI + 线上 API），用配置里选定的那个
  const provider = (providerId
    ? config.providers.find((item) => item.id === providerId)
    : config.providers.find((item) => item.id === config.videoProviderId)
      ?? config.providers.find((item) => item.kind === 'video')) as Provider | undefined;
  if (!provider) {
    throw new Error('还没有视频服务。打开「设置 → 模型服务」添加一个类型为「视频」的服务');
  }
  if (provider.kind !== 'video') {
    throw new Error(`「${provider.name}」不是视频服务，去「设置 → 模型服务」重新选一个`);
  }

  const backendId = provider.params.videoBackend ?? 'api';
  const apiKey = loadSecrets()[provider.id] ?? '';
  // ComfyUI 走 SSH，不需要 API Key；线上 API / New API 必须有
  if (backendId !== 'comfy' && !apiKey) {
    throw new Error(`「${provider.name}」还没有填 API Key，去「设置 → 模型服务」补上`);
  }

  // 本地 ComfyUI 没有「模型档位」这回事，时长上限只看服务设置
  const caps =
    backendId === 'comfy'
      ? comfyCapsOf(provider.params.videoMaxSeconds)
      : capsOf(provider.model, provider.params.videoMaxSeconds);
  const ratio = ratioOf(aspectRatio, caps.ratioMode);
  return {
    context: {
      providerId: provider.id,
      providerName: provider.name,
      baseUrl: provider.baseUrl.replace(/\/+$/, ''),
      apiKey,
      model: provider.model,
      params: provider.params,
      signal: new AbortController().signal,
    },
    service: {
      providerId: provider.id,
      providerName: provider.name,
      model: provider.model,
      maxSeconds: caps.maxSeconds,
      resolution: caps.resolution,
      ratioNote: ratio.note,
    },
    ratio: ratio.value,
  };
}

/** 看板要能显示「为什么不能生成」，所以把失败原因一起带出来 */
function peekService(aspectRatio: string): { service: CanvasVideoService | null; error: string | null } {
  try {
    return { service: resolveVideoTarget(aspectRatio).service, error: null };
  } catch (cause) {
    return { service: null, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

interface SegmentRow {
  id: string;
  episode_id: string;
  seq: number;
  title: string;
  duration_target: number;
  performance_mode: CanvasSegmentView['performanceMode'];
  carry_in: string | null;
  carry_out: string | null;
  combat_bible: string | null;
  /** H3 版拆镜产出的两条音轨；其他技能为空 */
  soundscape: string | null;
  music: string | null;
  content_hash: string;
  shot_count: number;
  is_valid: number;
  violation: 'shot_count' | 'duration_sum' | null;
  stale: number;
  split_snapshot_id: string | null;
  prompt_version: string | null;
}

function loadSegment(segmentId: string): SegmentRow | null {
  return (
    (getDatabase()
      .prepare(
        `SELECT s.id, s.episode_id, s.seq, s.title, s.duration_target, s.performance_mode,
                s.carry_in, s.carry_out, s.combat_bible, s.soundscape, s.music,
                s.content_hash, s.split_snapshot_id, s.prompt_version,
                v.shot_count, v.is_valid, v.violation,
                (SELECT COUNT(*) FROM v_stale_segments st WHERE st.segment_id = s.id) AS stale
           FROM segments s
           JOIN v_segment_validation v ON v.segment_id = s.id
          WHERE s.id = ?`,
      )
      .get(segmentId) as SegmentRow | undefined) ?? null
  );
}

function blockedReason(
  segment: SegmentRow,
  service: CanvasVideoService | null,
  serviceError: string | null,
): string | null {
  if (!service) return serviceError ?? '还没有视频服务，去「设置 → 模型服务」加一个类型为「视频」的服务';
  if (!segment.is_valid) {
    return segment.violation === 'shot_count'
      ? '镜头数不对，先在「镜」里补齐或删掉多余的镜头'
      : '镜头总时长不等于段长，先在「镜」里改好';
  }
  if (segment.duration_target > service.maxSeconds) {
    // 报服务名而不是模型名：ComfyUI 的 model 字段只是个占位，读出来没法看
    return `「${service.providerName}」单次最长 ${service.maxSeconds} 秒，这一段 ${segment.duration_target} 秒`;
  }
  return null;
}

function outputsOf(segmentId: string, sourceStale = false): CanvasOutputView[] {
  const outputReferencesOf = (selectionJson: string | null): CanvasOutputReferenceView[] => {
    if (!selectionJson) return [];
    let ids: string[];
    try {
      const parsed: unknown = JSON.parse(selectionJson);
      if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string')) return [];
      ids = [...new Set(parsed)];
    } catch {
      return [];
    }
    if (ids.length === 0) return [];

    const placeholders = ids.map(() => '?').join(', ');
    const rows = getDatabase()
      .prepare(
        `SELECT i.id, i.asset_version_id, a.name AS asset_name, a.asset_type,
                v.label AS version_label, i.role, i.file_path,
                EXISTS(SELECT 1 FROM v_stale_images s WHERE s.image_id = i.id) AS stale
           FROM asset_images i
           JOIN asset_versions v ON v.id = i.asset_version_id
           JOIN assets a ON a.id = v.asset_id
          WHERE i.id IN (${placeholders})`,
      )
      .all(...ids) as Array<{
      id: string;
      asset_version_id: string;
      asset_name: string;
      asset_type: 'character' | 'prop' | 'scene';
      version_label: string;
      role: string;
      file_path: string;
      stale: number;
    }>;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];
      const file = path.join(mediaRoot(), row.file_path);
      return [{
        id: row.id,
        assetVersionId: row.asset_version_id,
        assetName: row.asset_name,
        versionLabel: row.version_label,
        assetType: row.asset_type,
        role: row.role,
        url: existsSync(file) ? toMediaUrl(row.file_path) : null,
        filePath: row.file_path,
        available: existsSync(file),
        stale: row.stale === 1,
      }];
    });
  };

  const rows = getDatabase()
    .prepare(
      `SELECT o.id, o.local_path, o.duration_ms, o.width, o.height, o.size_bytes,
              o.provider, o.is_selected, o.created_at,
              o.workflow_id, o.workflow_name, o.workflow_snapshot, o.reference_image_ids_json,
              (SELECT COUNT(*) FROM v_stale_outputs so WHERE so.id = o.id) AS stale
         FROM outputs o
        WHERE o.segment_id = ? AND o.kind = 'video'
        ORDER BY o.created_at DESC`,
    )
    .all(segmentId) as Array<{
    id: string;
    local_path: string | null;
    duration_ms: number | null;
    width: number | null;
    height: number | null;
    size_bytes: number | null;
    provider: string | null;
    is_selected: number;
    created_at: number;
    workflow_id: string | null;
    workflow_name: string | null;
    workflow_snapshot: string | null;
    reference_image_ids_json: string | null;
    stale: number;
  }>;

  return rows.map((row) => {
    // 文件被手工删掉时不要给播放器一个坏地址
    const missing = row.local_path ? !existsSync(path.join(mediaRoot(), row.local_path)) : true;
    return {
    id: row.id,
    url: missing || !row.local_path ? '' : toMediaUrl(row.local_path),
    filePath: row.local_path,
    missing,
    durationMs: row.duration_ms,
    width: row.width,
    height: row.height,
    sizeBytes: row.size_bytes,
    provider: row.provider,
    isSelected: row.is_selected === 1,
    stale: sourceStale || row.stale > 0,
    createdAt: row.created_at,
    workflow:
      row.workflow_id || row.workflow_name
        ? {
            id: row.workflow_id,
            name: row.workflow_name,
            hasSnapshot: Boolean(
              row.workflow_snapshot && existsSync(path.join(mediaRoot(), row.workflow_snapshot)),
            ),
          }
        : null,
      references: outputReferencesOf(row.reference_image_ids_json),
    };
  });
}

export function getCanvasBoard(
  episodeId: string,
  durationTarget: number | null = null,
  setId: string | null = null,
): CanvasBoard {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, seq, title, aspect_ratio, duration_target FROM episodes WHERE id = ?')
    .get(episodeId) as
    | { id: string; seq: number; title: string; aspect_ratio: string; duration_target: number }
    | undefined;
  if (!episode) throw new Error('这一集不存在');

  const sets = durationSetsOf(episodeId);
  const active = pickDuration(durationTarget, episode.duration_target, sets);
  const segmentSets = segmentSetsOf(episodeId, active);
  const set = pickSet(setId, segmentSets);

  const { service, error: serviceError } = peekService(episode.aspect_ratio);
  // 一档一套都没有：画页显示「这一档还没有分镜」，不用再去查段落
  const rows = set
    ? (db
        .prepare(
          `SELECT s.id, s.episode_id, s.seq, s.title, s.duration_target, s.performance_mode,
                  s.carry_in, s.carry_out, s.content_hash, v.shot_count, v.is_valid, v.violation,
                  (SELECT COUNT(*) FROM v_stale_segments st WHERE st.segment_id = s.id) AS stale
             FROM segments s
             JOIN v_segment_validation v ON v.segment_id = s.id
            WHERE s.set_id = ?
            ORDER BY s.seq`,
        )
        .all(set.id) as SegmentRow[])
    : [];

  const sourceState = splitSourceStaleness(episodeId);
  const segments: CanvasSegmentView[] = rows.map((row) => {
    const sourceStale = sourceState.segmentIds.has(row.id);
    const outputs = outputsOf(row.id, sourceStale);
    return {
      id: row.id,
      seq: row.seq,
      title: row.title,
      durationTarget: row.duration_target,
      performanceMode: row.performance_mode ?? 'normal',
      shotCount: row.shot_count,
      valid: row.is_valid === 1,
      violation: row.violation,
      stale: sourceStale || row.stale > 0,
      outputs,
      selected: outputs.find((item) => item.isSelected) ?? null,
      blocked: sourceState.segmentIssues.get(row.id) ?? (running.has(row.id) ? null : blockedReason(row, service, serviceError)),
    };
  });

  return {
    episodeId: episode.id,
    episodeSeq: episode.seq,
    episodeTitle: episode.title,
    aspectRatio: episode.aspect_ratio,
    durationTarget: active,
    durationSets: sets,
    segmentSets,
    activeSetId: set?.id ?? null,
    service,
    segments,
    runningSegmentId: [...running.keys()].find((id) => segments.some((s) => s.id === id)) ?? null,
  };
}

/**
 * 这一段该用哪些参考图。
 *
 * 来源：段内镜头绑定的资产版本 → 它们的图（有主图用主图）。
 * 每个绑定的资产版本取一张图：主图优先，主图文件失效时回退到该资产最早的有效图。
 * 顺序按「角色 → 场景 → 道具」排；不再限制整个段落只能带三张。
 */
/**
 * 这一段拆镜时冻结的技能是不是 H3 版。
 *
 * 看的技能自己声明的 `provides`，不去猜「action 是不是英文」——用户在工作室里
 * 后来切换全局技能不应改变旧分镜的提示词格式。旧段落没有快照时才回退当前技能。
 */
function usesH3Skill(segment: SegmentRow): boolean {
  if (segment.split_snapshot_id) {
    try {
      const snapshot = loadSplitSnapshot(segment.split_snapshot_id, true);
      return (snapshot.skill.manifest.provides ?? []).includes('h3');
    } catch {
      // 旧数据或损坏快照继续走兼容回退；来源门槛会在生成入口单独报错。
    }
  }
  try {
    return (skillForTask('shot-split').manifest.provides ?? []).includes('h3');
  } catch {
    return false;
  }
}

interface ReferenceRow {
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

function confirmedReferenceSelectionOf(segmentId: string): string[] | null {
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

function referenceRowsOf(segmentId: string): ReferenceRow[] {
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

function referencePreviewOf(segmentId: string): CanvasReferencePreview {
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

function selectedReferenceRowsOf(segmentId: string, selectedImageIds?: readonly string[]): ReferenceRow[] {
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

interface SegmentPromptResult {
  prompt: string;
  styleHash: string;
  stylePrompt: string;
  styleMedium: string;
}

function segmentPromptOf(segment: SegmentRow, referenceRows: ReferenceRow[] = []): SegmentPromptResult {
  const db = getDatabase();
  const shots = db
    .prepare(
      `SELECT seq, duration_ms, shot_size, camera, lighting, mood, action, dialogue, sfx
         FROM shots WHERE segment_id = ? ORDER BY seq`,
    )
    .all(segment.id) as Array<{
    seq: number;
    duration_ms: number;
    shot_size: string | null;
    camera: string | null;
    lighting: string | null;
    mood: string | null;
    action: string;
    dialogue: string | null;
    sfx: string | null;
  }>;

  const referenceByVersion = new Map(
    referenceRows.map((row, index) => [
      row.assetVersionId,
      {
        index: index + 1,
        name: row.assetName,
        role: row.role,
        description: row.description,
        brief: row.brief,
        subjectLabel: `<Subject ${index + 1}>`,
      },
    ]),
  );
  const shotReferenceRows = db
    .prepare(
      `SELECT sh.seq, sa.asset_version_id
         FROM shots sh
         JOIN shot_assets sa ON sa.shot_id = sh.id
        WHERE sh.segment_id = ?
        ORDER BY sh.seq, sa.role, sa.asset_version_id`,
    )
    .all(segment.id) as Array<{ seq: number; asset_version_id: string }>;
  const shotReferences = new Map<number, Array<{ index: number; name: string; role: ShotAssetRole; description: string | null; brief: string; subjectLabel: string }>>();
  for (const row of shotReferenceRows) {
    const reference = referenceByVersion.get(row.asset_version_id);
    if (!reference) continue;
    const current = shotReferences.get(row.seq) ?? [];
    if (!current.some((item) => item.index === reference.index)) current.push(reference);
    shotReferences.set(row.seq, current);
  }

  const assets = db
    .prepare(
      `SELECT a.name, sa.role, av.description
         FROM shots sh
         JOIN shot_assets sa   ON sa.shot_id = sh.id
         JOIN asset_versions av ON av.id = sa.asset_version_id
         JOIN assets a          ON a.id = av.asset_id
        WHERE sh.segment_id = ?
        GROUP BY a.name, sa.role
        ORDER BY MIN(sh.seq)`,
    )
    .all(segment.id) as Array<{ name: string; role: string; description: string | null }>;

  const episode = db
    .prepare('SELECT aspect_ratio, project_id FROM episodes WHERE id = ?')
    .get(segment.episode_id) as { aspect_ratio: string; project_id: string } | undefined;
  if (!episode) throw new Error('这一集不存在');
  const style = getProjectAssetStyle(episode.project_id);

  const payload = {
    seq: segment.seq,
    title: segment.title,
    durationTarget: segment.duration_target,
    aspectRatio: episode?.aspect_ratio ?? '16:9',
    carryIn: segment.carry_in,
    carryOut: segment.carry_out,
    combatBible: segment.combat_bible,
    performanceMode: segment.performance_mode,
    stylePrompt: style.prompt,
    styleMedium: style.profile.medium,
    shots: shots.map((shot) => ({
      durationMs: shot.duration_ms,
      shotSize: shot.shot_size,
      camera: shot.camera,
      lighting: shot.lighting,
      mood: shot.mood,
      action: shot.action,
      dialogue: shot.dialogue,
      sfx: shot.sfx,
      references: shotReferences.get(shot.seq) ?? [],
    })),
    references: referenceRows.map((row, index) => ({
      index: index + 1,
      name: row.assetName,
      role: row.role,
      description: row.description,
      brief: row.brief,
      subjectLabel: `<Subject ${index + 1}>`,
    })),
    assets: assets.map((asset) => ({
      name: asset.name,
      // 传英文键：提示词里的中文标题由 video.mjs 统一决定，避免两处各翻一次
      role: asset.role,
      description: asset.description,
    })),
  };

  // 采用拆镜时冻结的技能格式；后续切换全局技能不改写旧分镜。
  const prompt = usesH3Skill(segment)
    ? buildH3Prompt({
      ...payload,
      soundscape: segment.soundscape,
      music: segment.music,
    })
    : buildSegmentPrompt(payload);
  return { prompt, styleHash: style.hash, stylePrompt: style.prompt, styleMedium: style.profile.medium };
}

/** 只给界面看一段会发出去的提示词，不花 token */
export function previewSegmentReferences(segmentId: string): CanvasReferencePreview {
  if (!loadSegment(segmentId)) throw new Error('这个段落不存在');
  return referencePreviewOf(segmentId);
}

export function previewSegmentPrompt(segmentId: string, selectedImageIds?: string[]): string {
  assertSegmentSnapshotCurrent(segmentId);
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');
  return segmentPromptOf(segment, selectedReferenceRowsOf(segmentId, selectedImageIds)).prompt;
}

/** 确认过的候选图文件丢了：退回主图优先的默认选择，不让整份清单失败 */
function seedReferenceRows(segmentId: string): ReferenceRow[] {
  try {
    return selectedReferenceRowsOf(segmentId).filter((row) => row.available);
  } catch {
    return chooseReferenceRows(referenceRowsOf(segmentId).filter((row) => row.available)) as unknown as ReferenceRow[];
  }
}

/**
 * 分镜铺入画布的清单：一段一个视频节点，资产按图去重后全片共用。
 * 提示词与「画」页生成同一份拼装，资产顺序就是提示词里图号的顺序。
 * 不校验拆镜快照：分镜过时只是提示词取材旧，不该拦住铺画布。
 */
export function buildEpisodeCanvasSeed(input: {
  episodeId: string;
  durationTarget: number;
  setId: string | null;
}): CanvasSeed {
  const board = getCanvasBoard(input.episodeId, input.durationTarget, input.setId);
  const episode = getDatabase()
    .prepare('SELECT seq, title FROM episodes WHERE id = ?')
    .get(input.episodeId) as { seq: number; title: string } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const assets = new Map<string, CanvasSeedAsset>();
  const missing = new Set<string>();
  const segments: CanvasSeedSegment[] = [];

  for (const view of board.segments) {
    const segment = loadSegment(view.id);
    if (!segment) continue;
    for (const item of referencePreviewOf(view.id).missingVersions) {
      missing.add(item.versionLabel ? `${item.assetName} · ${item.versionLabel}` : item.assetName);
    }

    const rows = seedReferenceRows(view.id);
    const assetKeys: string[] = [];
    for (const row of rows) {
      if (!assetKeys.includes(row.id)) assetKeys.push(row.id);
      if (assets.has(row.id)) continue;
      const position = assetGridPosition(assets.size);
      assets.set(row.id, {
        key: row.id,
        name: row.versionLabel ? `${row.assetName} · ${row.versionLabel}` : row.assetName,
        imageUrl: toMediaUrl(row.filePath),
        filePath: row.filePath,
        assetId: row.assetId,
        versionId: row.assetVersionId,
        x: position.x,
        y: position.y,
      });
    }

    const position = segmentPosition(view.seq);
    segments.push({
      segmentId: view.id,
      seq: view.seq,
      title: view.title,
      durationSeconds: view.durationTarget,
      prompt: segmentPromptOf(segment, rows).prompt,
      assetKeys,
      x: position.x,
      y: position.y,
    });
  }

  const setName = board.segmentSets.find((item) => item.id === board.activeSetId)?.label || '分镜';
  return {
    episodeId: input.episodeId,
    setId: board.activeSetId,
    name: `第 ${episode.seq} 集 · ${board.durationTarget} 秒 · ${setName}`,
    aspectRatio: board.aspectRatio,
    segments,
    assets: [...assets.values()],
    missingAssetNames: [...missing],
  };
}

interface StoredVideoJobInput {
  providerId: string;
  provider: string;
  baseUrl: string;
  model: string;
  prompt: string;
  duration: number;
  resolution: string;
  aspectRatio: string;
  backend: string;
  referenceImageIds?: string[];
  sourceHash: string;
}

interface ResumeVideoState {
  jobId: string;
  taskId: string;
  input: StoredVideoJobInput;
}

export async function generateSegmentVideo(
  segmentId: string,
  hooks: { selectedImageIds?: string[]; onProgress?: (progress: CanvasProgress) => void; resume?: ResumeVideoState } = {},
): Promise<CanvasBoard> {
  assertSegmentSnapshotCurrent(segmentId);
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');
  if (running.has(segmentId)) throw new Error('这一段正在生成，等它结束或先取消');

  const episode = getDatabase()
    .prepare('SELECT aspect_ratio FROM episodes WHERE id = ?')
    .get(segment.episode_id) as { aspect_ratio: string } | undefined;
  const resolved = resolveVideoTarget(episode?.aspect_ratio ?? '16:9', hooks.resume?.input.providerId ?? null);
  if (hooks.resume) {
    resolved.context.baseUrl = hooks.resume.input.baseUrl.replace(/\/+$/, '');
    resolved.context.model = hooks.resume.input.model;
    resolved.service.model = hooks.resume.input.model;
    resolved.service.resolution = hooks.resume.input.resolution;
    resolved.ratio = hooks.resume.input.aspectRatio;
  }
  const effectiveService = hooks.resume
    ? { ...resolved.service, maxSeconds: Math.max(resolved.service.maxSeconds, segment.duration_target) }
    : resolved.service;
  const blocked = blockedReason(segment, effectiveService, null);
  if (blocked) throw new Error(blocked);
  if (hooks.resume && hooks.resume.input.sourceHash !== segment.content_hash) throw new Error('远端任务对应的分镜已经改变，不能把旧结果写到新分镜上');
  const backendId = (hooks.resume?.input.backend ?? resolved.context.params.videoBackend ?? 'api') as 'api' | 'comfy' | 'newapi' | 'buliang';
  if (hooks.resume && backendId === 'comfy') throw new Error('这个本地视频任务不能通过远端任务号找回');

  // 生成请求带入的选择就是用户这次确认的结果，先保存再读取文件。
  if (!hooks.resume && hooks.selectedImageIds !== undefined) saveSegmentReferenceSelection(segmentId, hooks.selectedImageIds);

  // 参考图先算出来：提示词里的 @图片N / <Picture N> 必须与本次实际上传顺序一致，
  // 所以后面组装请求时复用同一份结果，不重复查库
  const referenceRows = hooks.resume ? [] : selectedReferenceRowsOf(segmentId, hooks.selectedImageIds);
  const referenceFiles = referenceRows.map((row) => row.file);
  const promptResult = hooks.resume ? null : segmentPromptOf(segment, referenceRows);
  const prompt = hooks.resume ? hooks.resume.input.prompt : promptResult!.prompt;
  const referenceImageIds = hooks.resume?.input.referenceImageIds
    ?? hooks.selectedImageIds
    ?? confirmedReferenceSelectionOf(segmentId)
    ?? [];
  const controller = new AbortController();
  running.set(segmentId, controller);

  const started = Date.now();
  const report = (phase: CanvasProgress['phase'], percent: number, note: string | null = null): void => {
    hooks.onProgress?.({
      segmentId,
      phase,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      elapsedMs: Date.now() - started,
      note,
    });
  };

  const db = getDatabase();
  const jobId = hooks.resume?.jobId ?? `job_${randomUUID()}`;
  const now = Date.now();
  if (hooks.resume) {
    db.prepare(`UPDATE jobs SET status = 'running', progress = 10, error_message = NULL,
      finished_at = NULL, started_at = COALESCE(started_at, ?) WHERE id = ?`).run(now, jobId);
  } else db.prepare(
    `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
                       status, progress, input_json, created_at, started_at)
     VALUES (?, (SELECT project_id FROM episodes WHERE id = ?), ?, 'segment', ?, 'video_gen', ?,
             'running', 3, ?, ?, ?)`,
  ).run(
    jobId,
    segment.episode_id,
    segment.episode_id,
    segmentId,
    `${segmentId}:video:${now}:${randomUUID().slice(0, 8)}`,
    JSON.stringify({
      provider: resolved.context.providerName,
      providerId: resolved.context.providerId,
      baseUrl: resolved.context.baseUrl,
      model: resolved.context.model,
      prompt,
      styleHash: promptResult!.styleHash,
      stylePrompt: promptResult!.stylePrompt,
      styleMedium: promptResult!.styleMedium,
      duration: segment.duration_target,
      resolution: resolved.service.resolution,
      aspectRatio: resolved.ratio,
      backend: backendId,
      referenceImageCount: referenceFiles.length,
      referenceImageIds,
      sourceHash: segment.content_hash,
    }),
    now,
    now,
  );

  const failJob = (message: string, status: 'failed' | 'cancelled'): void => {
    db.prepare(`UPDATE jobs SET status = ?, error_message = ?, finished_at = ? WHERE id = ?`).run(
      status,
      message.slice(0, 500),
      Date.now(),
      jobId,
    );
  };

  try {
    const backend = videoBackendOf(backendId);
    const request: VideoRequest = {
      prompt,
      durationSeconds: segment.duration_target,
      aspectRatio: resolved.ratio,
      resolution: resolved.service.resolution,
      // 带上服务模型，check 才能按能力表拦住超长或超量素材
      model: resolved.context.model,
      referenceImages: referenceFiles,
    };

    report('submit', 4, referenceFiles.length ? `已带入 ${referenceFiles.length} 张资产参考图` : '本段没有可用资产参考图');

    const blockedByBackend = backend.check(request);
    if (blockedByBackend) throw new Error(blockedByBackend);

    const result = await backend.generate(
      { ...resolved.context, signal: controller.signal },
      request,
      (progress) => report('render', progress.percent, progress.note),
      {
        existingTaskId: hooks.resume?.taskId ?? null,
        onAccepted: (taskId) => {
          db.prepare('UPDATE jobs SET progress = 10, output_json = ? WHERE id = ?').run(JSON.stringify({
            providerTaskId: taskId,
            phase: 'polling',
            providerId: resolved.context.providerId,
            providerName: resolved.context.providerName,
            baseUrl: resolved.context.baseUrl,
            model: resolved.context.model,
            backend: backendId,
          }), jobId);
        },
      },
    );

    if (controller.signal.aborted) throw new Error(CANCEL_MESSAGE);
    report('download', 94);

    const dir = path.join(mediaRoot(), 'outputs', segment.episode_id);
    await mkdir(dir, { recursive: true });
    const outputId = `out_${randomUUID()}`;
    const fileName = `${randomUUID()}${result.ext}`;
    await writeFile(path.join(dir, fileName), result.buffer);
    const relative = path.join('outputs', segment.episode_id, fileName).split(path.sep).join('/');

    // 工作流快照：工作流会被重新导入、参数会被改，只记名字将来对不上。
    // 存成文件，和这条视频放在一起，谁什么时候想复查都能翻出来。
    let snapshotPath: string | null = null;
    if (result.workflow) {
      const snapshotName = `${outputId}.workflow.json`;
      const snapshot = {
        generatedAt: new Date().toISOString(),
        provider: resolved.context.providerName,
        workflowId: result.workflow.id,
        workflowName: result.workflow.name,
        prompt,
        durationSeconds: segment.duration_target,
        aspectRatio: resolved.ratio,
        resolution: resolved.service.resolution,
        // 传进工作流的参考图（ComfyUI 那边是文件名，线上是 URL）
        referenceImages: result.workflow.referenceImages,
        referenceImageIds,
        // 在工作流面板里改过的参数
        overrides: result.workflow.overrides,
        // 真正提交出去的那份工作流
        workflow: result.workflow.api,
      };
      await writeFile(path.join(dir, snapshotName), JSON.stringify(snapshot, null, 2), 'utf8');
      snapshotPath = path.join('outputs', segment.episode_id, snapshotName).split(path.sep).join('/');
    }

    const hasSelected = (
      db
        .prepare(`SELECT COUNT(*) AS n FROM outputs WHERE segment_id = ? AND kind = 'video' AND is_selected = 1`)
        .get(segmentId) as { n: number }
    ).n;

    db.prepare(
      `INSERT INTO outputs (id, job_id, episode_id, segment_id, kind, provider, provider_task_id,
                            remote_url, local_path, duration_ms, width, height, size_bytes,
                            source_hash, is_selected, created_at,
                            workflow_id, workflow_name, workflow_snapshot, reference_image_ids_json)
       VALUES (?, ?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      outputId,
      jobId,
      segment.episode_id,
      segmentId,
      resolved.context.providerName,
      result.taskId,
      result.remoteUrl,
      relative,
      result.durationMs,
      result.width,
      result.height,
      result.buffer.length,
      segment.content_hash,
      hasSelected > 0 ? 0 : 1,
      Date.now(),
      result.workflow?.id ?? null,
      result.workflow?.name ?? null,
      snapshotPath,
      JSON.stringify(referenceImageIds),
    );

    db.prepare(`UPDATE jobs SET status = 'succeeded', progress = 100, output_json = ?, finished_at = ? WHERE id = ?`).run(
      JSON.stringify({
        url: result.remoteUrl,
        file: relative,
        model: resolved.context.model,
        resolution: resolved.service.resolution,
        aspectRatio: resolved.ratio,
        backend: backendId,
        providerTaskId: result.taskId,
        phase: 'completed',
      }),
      Date.now(),
      jobId,
    );
  } catch (error) {
    const aborted = controller.signal.aborted;
    const message = error instanceof Error ? error.message : String(error);
    failJob(aborted ? CANCEL_MESSAGE : message, aborted ? 'cancelled' : 'failed');
    throw new Error(aborted ? CANCEL_MESSAGE : message);
  } finally {
    running.delete(segmentId);
  }

  // 这两步要放在 finally 之后：running 里还有这一段时生成的看板，
  // 会把「正在生成」一起带回去，界面拿到它就不会切到「已生成」。
  report('download', 100);
  // 回到生成它的那一套：一档可能有好几套分镜，别跳去默认那套
  return getCanvasBoard(segment.episode_id, segment.duration_target, setOfSegment(segment.id));
}

function objectOf(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** 继续轮询已经提交的线上任务；绝不再次调用生成 POST。 */
export async function recoverVideoJob(jobId: string): Promise<CanvasBoard> {
  const db = getDatabase();
  const row = db.prepare(`SELECT id, status, target_id, input_json, output_json
    FROM jobs WHERE id = ? AND kind = 'video_gen'`).get(jobId) as {
      id: string;
      status: string;
      target_id: string | null;
      input_json: string | null;
      output_json: string | null;
    } | undefined;
  if (!row || !row.target_id) throw new Error('这个视频任务不存在或缺少段落');
  if (row.status === 'running' || row.status === 'queued') throw new Error('这个任务仍在运行');

  const existing = db.prepare(`SELECT id FROM outputs WHERE job_id = ? AND kind = 'video' LIMIT 1`).get(jobId) as { id: string } | undefined;
  const segment = loadSegment(row.target_id);
  if (!segment) throw new Error('原分镜已被删除，无法找回视频');
  if (existing) {
    db.prepare(`UPDATE jobs SET status = 'succeeded', progress = 100, error_message = NULL,
      finished_at = COALESCE(finished_at, ?) WHERE id = ?`).run(Date.now(), jobId);
    return getCanvasBoard(segment.episode_id, segment.duration_target, setOfSegment(segment.id));
  }

  const input = objectOf(row.input_json);
  const output = objectOf(row.output_json);
  const taskId = typeof output.providerTaskId === 'string' ? output.providerTaskId.trim() : '';
  const backend = typeof input.backend === 'string' ? input.backend : typeof output.backend === 'string' ? output.backend : '';
  if (!taskId || (backend && backend !== 'api' && backend !== 'newapi' && backend !== 'buliang')) {
    throw new Error('这个任务没有可找回的远端任务号');
  }
  const stored: StoredVideoJobInput = {
    providerId: typeof input.providerId === 'string' ? input.providerId : '',
    provider: typeof input.provider === 'string' ? input.provider : '',
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl : '',
    model: typeof input.model === 'string' ? input.model : '',
    prompt: typeof input.prompt === 'string' ? input.prompt : '',
    duration: Number(input.duration),
    resolution: typeof input.resolution === 'string' ? input.resolution : '',
    aspectRatio: typeof input.aspectRatio === 'string' ? input.aspectRatio : '',
    backend,
    referenceImageIds: Array.isArray(input.referenceImageIds)
      ? input.referenceImageIds.filter((id): id is string => typeof id === 'string')
      : [],
    sourceHash: typeof input.sourceHash === 'string' ? input.sourceHash : '',
  };
  if (!stored.providerId || !stored.baseUrl || !stored.model || !stored.prompt || !stored.resolution || !stored.aspectRatio || !stored.sourceHash) {
    throw new Error('远端任务记录不完整，无法安全找回');
  }
  return generateSegmentVideo(row.target_id, { resume: { jobId, taskId, input: stored } });
}

export function cancelSegmentVideo(segmentId: string): void {
  const controller = running.get(segmentId);
  if (controller) controller.abort();
}

/** 产物的集与档：刷新看板时要回到它所在的那一份分镜 */
function setOfSegment(segmentId: string): string | null {
  const row = getDatabase().prepare('SELECT set_id FROM segments WHERE id = ?').get(segmentId) as
    | { set_id: string }
    | undefined;
  return row?.set_id ?? null;
}

function contextOfOutput(outputId: string): {
  episodeId: string;
  durationTarget: number;
  setId: string | null;
} {
  const row = getDatabase()
    .prepare(
      `SELECT o.episode_id, s.duration_target, s.set_id
         FROM outputs o JOIN segments s ON s.id = o.segment_id
        WHERE o.id = ? AND o.kind = 'video'`,
    )
    .get(outputId) as { episode_id: string; duration_target: number; set_id: string } | undefined;
  if (!row) throw new Error('这条视频不存在');
  return { episodeId: row.episode_id, durationTarget: row.duration_target, setId: row.set_id };
}

/**
 * 读一条片子的工作流快照。
 *
 * 线上 API 生成的没有快照，返回 null；文件被手工删了也返回 null，
 * 界面据此隐藏入口而不是弹一个空窗。
 */
export function readOutputWorkflow(outputId: string): CanvasWorkflowSnapshot | null {
  const row = getDatabase()
    .prepare(
      `SELECT o.workflow_snapshot, st.label AS set_label, st.seq AS set_seq
         FROM outputs o
         JOIN segments s ON s.id = o.segment_id
         JOIN segment_sets st ON st.id = s.set_id
        WHERE o.id = ? AND o.kind = 'video'`,
    )
    .get(outputId) as { workflow_snapshot: string | null; set_label: string; set_seq: number } | undefined;
  if (!row?.workflow_snapshot) return null;

  const file = path.join(mediaRoot(), row.workflow_snapshot);
  if (!existsSync(file)) return null;
  try {
    // 套名现查而不是写进快照：快照是生成当时的记录，套可能后来改名
    return {
      ...(JSON.parse(readFileSync(file, 'utf8')) as CanvasWorkflowSnapshot),
      setLabel: row.set_label,
      setSeq: row.set_seq,
    };
  } catch {
    return null;
  }
}

export function selectCanvasOutput(outputId: string): CanvasBoard {
  const db = getDatabase();
  const { episodeId, durationTarget, setId } = contextOfOutput(outputId);
  const row = db.prepare('SELECT segment_id FROM outputs WHERE id = ?').get(outputId) as
    | { segment_id: string }
    | undefined;
  if (!row) throw new Error('这条视频不存在');
  db.transaction(() => {
    db.prepare('UPDATE outputs SET is_selected = 0 WHERE segment_id = ? AND kind = ?').run(row.segment_id, 'video');
    db.prepare('UPDATE outputs SET is_selected = 1 WHERE id = ?').run(outputId);
  })();
  return getCanvasBoard(episodeId, durationTarget, setId);
}

export async function deleteCanvasOutput(outputId: string): Promise<CanvasBoard> {
  const db = getDatabase();
  const { episodeId, durationTarget, setId } = contextOfOutput(outputId);
  const row = db
    .prepare('SELECT segment_id, local_path, is_selected FROM outputs WHERE id = ?')
    .get(outputId) as { segment_id: string; local_path: string | null; is_selected: number } | undefined;
  if (!row) throw new Error('这条视频不存在');

  db.transaction(() => {
    db.prepare('DELETE FROM outputs WHERE id = ?').run(outputId);
    if (row.is_selected === 1) {
      // 删掉主片后，让最新的那条接班；一条都不剩就空着
      const next = db
        .prepare(`SELECT id FROM outputs WHERE segment_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 1`)
        .get(row.segment_id) as { id: string } | undefined;
      if (next) db.prepare('UPDATE outputs SET is_selected = 1 WHERE id = ?').run(next.id);
    }
  })();

  if (row.local_path) {
    const absolute = path.join(mediaRoot(), row.local_path);
    await unlink(absolute).catch(() => undefined);
  }
  return getCanvasBoard(episodeId, durationTarget, setId);
}
