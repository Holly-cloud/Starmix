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
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CanvasBoard, CanvasProgress, ShotAssetRole } from '../../../../platform/contract';
import { buildSegmentPrompt, buildH3Prompt } from '../prompt/video.mjs';
import { mediaRoot } from '../../../../platform/core/media-paths';
import { getDatabase } from '../../../../platform/core/db';
import { getProjectAssetStyle } from '../../../assets';
import { assertSegmentSnapshotCurrent, loadSplitSnapshot } from '../../../storyboard/read';
import { skillForTask } from '../../../../platform/render/skills';
import { videoBackendOf } from '../../../../platform/video/videobackend-registry';
import type { VideoRequest } from '../../../../platform/video/videobackends';
import {
  blockedReason,
  getCanvasBoard,
  loadSegment,
  resolveVideoTarget,
  running,
  setOfSegment,
  type SegmentRow,
} from '../store/board';
import {
  confirmedReferenceSelectionOf,
  saveSegmentReferenceSelection,
  selectedReferenceRowsOf,
  type ReferenceRow,
} from '../store/references';

const CANCEL_MESSAGE = '已取消生成，没有写入任何文件';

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

interface SegmentPromptResult {
  prompt: string;
  styleHash: string;
  stylePrompt: string;
  styleMedium: string;
}

export function segmentPromptOf(segment: SegmentRow, referenceRows: ReferenceRow[] = []): SegmentPromptResult {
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

export function previewSegmentPrompt(segmentId: string, selectedImageIds?: string[]): string {
  assertSegmentSnapshotCurrent(segmentId);
  const segment = loadSegment(segmentId);
  if (!segment) throw new Error('这个段落不存在');
  return segmentPromptOf(segment, selectedReferenceRowsOf(segmentId, selectedImageIds)).prompt;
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
