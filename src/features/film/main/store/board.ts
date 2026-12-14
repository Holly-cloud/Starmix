import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  CanvasBoard,
  CanvasOutputView,
  CanvasOutputReferenceView,
  CanvasSegmentView,
  CanvasVideoService,
} from '../../../../platform/contract';
import { capsOf, comfyCapsOf, ratioOf } from '../../../../platform/video/caps.mjs';
import type { VideoBackendContext } from '../../../../platform/video/videobackends';
import { mediaRoot, toMediaUrl } from '../../../../platform/core/media-paths';
import { loadConfig } from '../../../../platform/config/config';
import type { Provider } from '../../../../platform/config/config';
import { getDatabase } from '../../../../platform/core/db';
import { loadSecrets } from '../../../../platform/config/secrets';
import { durationSetsOf, pickDuration, pickSet, segmentSetsOf } from '../../../storyboard/main/store/shots';
import { splitSourceStaleness } from '../../../storyboard/read';

/** segmentId → 取消开关。同一段同时只允许一个任务。 */
export const running = new Map<string, AbortController>();

export interface VideoTarget {
  context: VideoBackendContext;
  service: CanvasVideoService;
  ratio: string;
}

export function resolveVideoTarget(aspectRatio: string, providerId: string | null = null): VideoTarget {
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
export function peekService(aspectRatio: string): { service: CanvasVideoService | null; error: string | null } {
  try {
    return { service: resolveVideoTarget(aspectRatio).service, error: null };
  } catch (cause) {
    return { service: null, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

export interface SegmentRow {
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

export function loadSegment(segmentId: string): SegmentRow | null {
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

export function blockedReason(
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

/** 产物的集与档：刷新看板时要回到它所在的那一份分镜 */
export function setOfSegment(segmentId: string): string | null {
  const row = getDatabase().prepare('SELECT set_id FROM segments WHERE id = ?').get(segmentId) as
    | { set_id: string }
    | undefined;
  return row?.set_id ?? null;
}
