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
  CanvasProgress,
  CanvasReferenceGroupView,
  CanvasReferenceImageView,
  CanvasReferencePreview,
  CanvasSegmentView,
  CanvasVideoService,
  CanvasWorkflowSnapshot,
  ShotAssetRole,
} from '../shared/contract';
import { capsOf, comfyCapsOf, buildSegmentPrompt, buildH3Prompt, ratioOf } from '../shared/video.mjs';
import { mediaRoot, toMediaUrl } from './assets';
import { loadConfig } from './config';
import type { Provider } from './config';
import { getDatabase } from './db';
import { assertSegmentReviewed } from './split-review';
import { assertSegmentSnapshotCurrent, splitSourceStaleness } from './split-snapshots';
import { loadSecrets } from './secrets';
import { skillForTask } from './skills';
import { durationSetsOf, pickDuration, pickSet, segmentSetsOf } from './shots';
import { videoBackendOf } from './videobackend-registry';
import type { VideoBackendContext, VideoRequest } from './videobackends';
import { chooseReferenceRows } from '../shared/video-references.mjs';

const CANCEL_MESSAGE = '已取消生成，没有写入任何文件';

/** segmentId → 取消开关。同一段同时只允许一个任务。 */
const running = new Map<string, AbortController>();

interface VideoTarget {
  context: VideoBackendContext;
  service: CanvasVideoService;
  ratio: string;
}

function resolveVideoTarget(aspectRatio: string): VideoTarget {
  const config = loadConfig();
  // 可以同时存在多个视频服务（本地 ComfyUI + 线上 API），用配置里选定的那个
  const provider = (config.providers.find((item) => item.id === config.videoProviderId) ??
    config.providers.find((item) => item.kind === 'video')) as Provider | undefined;
  if (!provider) {
    throw new Error('还没有视频服务。打开「设置 → 模型服务」添加一个类型为「视频」的服务');
  }
  if (provider.kind !== 'video') {
    throw new Error(`「${provider.name}」不是视频服务，去「设置 → 模型服务」重新选一个`);
  }

  const backendId = provider.params.videoBackend ?? 'api';
  const apiKey = loadSecrets()[provider.id] ?? '';
  // ComfyUI 走 SSH，不需要 API Key；线上 API 必须有
  if (backendId === 'api' && !apiKey) {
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
}

function loadSegment(segmentId: string): SegmentRow | null {
  return (
    (getDatabase()
      .prepare(
        `SELECT s.id, s.episode_id, s.seq, s.title, s.duration_target, s.performance_mode,
                s.carry_in, s.carry_out, s.combat_bible, s.soundscape, s.music,
                s.content_hash, v.shot_count, v.is_valid, v.violation,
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
  const rows = getDatabase()
    .prepare(
      `SELECT o.id, o.local_path, o.duration_ms, o.width, o.height, o.size_bytes,
              o.provider, o.is_selected, o.created_at,
              o.workflow_id, o.workflow_name, o.workflow_snapshot,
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
 * 当前启用的分镜技能是不是 H3 版。
 *
 * 看的技能自己声明的 `provides`，不去猜「action 是不是英文」——用户在工作室里
 * 换一套技能，下一段就该按新写法拼。技能读不出来（文件坏了、目录不在）就退回
 * 默认的中文拼装，不能因为技能的事把生成卡死。
 */
function usesH3Skill(): boolean {
  try {
    return (skillForTask('shot-split').manifest.provides ?? []).includes('h3');
  } catch {
    return false;
  }
}

interface ReferenceRow {
  staleReason: string | null;
  id: string;
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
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
  asset_version_id: string;
  asset_name: string;
  version_label: string;
  file_path: string;
  role_rank: number;
  first_shot: number;
  is_primary: number;
  created_at: number;
}

const REFERENCE_ROLES: ShotAssetRole[] = ['subject', 'scene', 'prop'];

function referenceRowsOf(segmentId: string): ReferenceRow[] {
  const rows = getDatabase()
    .prepare(
      `SELECT ai.id, ai.asset_version_id, a.name AS asset_name, av.label AS version_label,
              ai.file_path, ai.is_primary, ai.created_at,
              (SELECT reason FROM v_stale_images x WHERE x.image_id = ai.id) AS stale_reason,
              MIN(CASE sa.role WHEN 'subject' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END) AS role_rank,
              MIN(s.seq) AS first_shot
         FROM shot_assets sa
         JOIN shots s ON s.id = sa.shot_id
         JOIN asset_images ai ON ai.asset_version_id = sa.asset_version_id
         JOIN asset_versions av ON av.id = ai.asset_version_id
         JOIN assets a ON a.id = av.asset_id
        WHERE s.segment_id = ?
        GROUP BY ai.id, ai.asset_version_id, a.name, av.label,
                 ai.file_path, ai.is_primary, ai.created_at`,
    )
    .all(segmentId) as ReferenceDbRow[];

  const root = mediaRoot();
  return rows.map((row) => {
    const file = path.resolve(root, row.file_path);
    const roleRank = Math.max(0, Math.min(2, Number(row.role_rank)));
    return {
      id: row.id,
      assetVersionId: row.asset_version_id,
      staleReason: row.stale_reason,
      assetName: row.asset_name,
      versionLabel: row.version_label,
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
  const defaultRows = chooseReferenceRows(validRows);
  const defaultIds = new Set(defaultRows.map((row) => row.id));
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
      selected: defaultIds.has(row.id),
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

  return {
    segmentId,
    groups,
    defaultImageIds: defaultRows.map((row) => row.id),
    selectedImageIds: groups.flatMap((group) => (group.selectedImageId ? [group.selectedImageId] : [])),
  };
}

function referenceImagesOf(segmentId: string, selectedImageIds?: readonly string[]): string[] {
  const rows = referenceRowsOf(segmentId);
  if (selectedImageIds === undefined) {
    return chooseReferenceRows(rows.filter((row) => row.available)).map((row) => row.file);
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const selectedRows: ReferenceRow[] = [];
  const selectedVersions = new Set<string>();
  for (const id of new Set(selectedImageIds)) {
    const row = byId.get(id);
    if (!row) throw new Error('参考图选择已过期，请重新打开预览后再生成');
    if (!row.available) throw new Error(`参考图文件不存在：${row.filePath}`);
    if (selectedVersions.has(row.assetVersionId)) throw new Error('同一资产版本只能选择一张参考图');
    selectedVersions.add(row.assetVersionId);
    selectedRows.push(row);
  }
  return chooseReferenceRows(selectedRows).map((row) => row.file);
}

function segmentPromptOf(segment: SegmentRow, referenceCount = 0): string {
  const db = getDatabase();
  const shots = db
    .prepare(
      `SELECT duration_ms, shot_size, camera, action, dialogue, sfx
         FROM shots WHERE segment_id = ? ORDER BY seq`,
    )
    .all(segment.id) as Array<{
    duration_ms: number;
    shot_size: string | null;
    camera: string | null;
    action: string;
    dialogue: string | null;
    sfx: string | null;
  }>;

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
    .prepare('SELECT aspect_ratio FROM episodes WHERE id = ?')
    .get(segment.episode_id) as { aspect_ratio: string } | undefined;

  const payload = {
    seq: segment.seq,
    title: segment.title,
    durationTarget: segment.duration_target,
    aspectRatio: episode?.aspect_ratio ?? '16:9',
    carryIn: segment.carry_in,
    carryOut: segment.carry_out,
    combatBible: segment.combat_bible,
    performanceMode: segment.performance_mode,
    shots: shots.map((shot) => ({
      durationMs: shot.duration_ms,
      shotSize: shot.shot_size,
      camera: shot.camera,
      action: shot.action,
      dialogue: shot.dialogue,
      sfx: shot.sfx,
    })),
    assets: assets.map((asset) => ({
      name: asset.name,
      // 传英文键：提示词里的中文标题由 video.mjs 统一决定，避免两处各翻一次
      role: asset.role,
      description: asset.description,
    })),
  };

  // 当前启用的分镜技能决定了这段分镜是哪种写法——H3 版用英文时间轴格式，
  // 其余（含武戏版）沿用中文的镜头序列表
  if (usesH3Skill()) {
    return buildH3Prompt({
      ...payload,
      soundscape: segment.soundscape,
      music: segment.music,
      referenceCount,
    });
  }

  return buildSegmentPrompt({ ...payload, referenceCount });
}

/** 只给界面看一段会发出去的提示词，不花 token */
export function previewSegmentReferences(segmentId: string): CanvasReferencePreview {
  if (!loadSegment(segmentId)) throw new Error('这个段落不存在');
  return referencePreviewOf(segmentId);
}

export function previewSegmentPrompt(segmentId: string, selectedImageIds?: string[]): string {
  assertSegmentSnapshotCurrent(segmentId);
  assertSegmentReviewed(segmentId);
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');
  return segmentPromptOf(segment, referenceImagesOf(segmentId, selectedImageIds).length);
}

export async function generateSegmentVideo(
  segmentId: string,
  hooks: { selectedImageIds?: string[]; onProgress?: (progress: CanvasProgress) => void } = {},
): Promise<CanvasBoard> {
  assertSegmentSnapshotCurrent(segmentId);
  assertSegmentReviewed(segmentId);
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');
  if (running.has(segmentId)) throw new Error('这一段正在生成，等它结束或先取消');

  const episode = getDatabase()
    .prepare('SELECT aspect_ratio FROM episodes WHERE id = ?')
    .get(segment.episode_id) as { aspect_ratio: string } | undefined;
  const resolved = resolveVideoTarget(episode?.aspect_ratio ?? '16:9');
  const blocked = blockedReason(segment, resolved.service, null);
  if (blocked) throw new Error(blocked);

  // 参考图先算出来：H3 的提示词开头要写一句「保持与参考图一致」，
  // 得先知道这次到底带了几张；后面组装请求时复用同一份，不重复查库
  const referenceFiles = referenceImagesOf(segmentId, hooks.selectedImageIds);
  const prompt = segmentPromptOf(segment, referenceFiles.length);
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
  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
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
      model: resolved.context.model,
      prompt,
      duration: segment.duration_target,
      resolution: resolved.service.resolution,
      aspectRatio: resolved.ratio,
      backend: resolved.context.params.videoBackend ?? 'api',
      referenceImageCount: referenceFiles.length,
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
    const backend = videoBackendOf(resolved.context.params.videoBackend);
    const request: VideoRequest = {
      prompt,
      durationSeconds: segment.duration_target,
      aspectRatio: resolved.ratio,
      resolution: resolved.service.resolution,
      referenceImages: referenceFiles,
    };

    report('submit', 4, referenceFiles.length ? `已带入 ${referenceFiles.length} 张资产参考图` : '本段没有可用资产参考图');

    const blockedByBackend = backend.check(request);
    if (blockedByBackend) throw new Error(blockedByBackend);

    const result = await backend.generate(
      { ...resolved.context, signal: controller.signal },
      request,
      (progress) => report('render', progress.percent, progress.note),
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
                            workflow_id, workflow_name, workflow_snapshot)
       VALUES (?, ?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    );

    db.prepare(`UPDATE jobs SET status = 'succeeded', progress = 100, output_json = ?, finished_at = ? WHERE id = ?`).run(
      JSON.stringify({
        url: result.remoteUrl,
        file: relative,
        model: resolved.context.model,
        resolution: resolved.service.resolution,
        aspectRatio: resolved.ratio,
        backend: resolved.context.params.videoBackend ?? 'api',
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
