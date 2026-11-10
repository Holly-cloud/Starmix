// 后台拆镜：把原来在对话框里逐段跑的循环搬到主进程。
//
// 这样做的唯一理由：拆 6–11 段要好几分钟，人不能一直被一个弹窗按在椅子上。
// 任务状态写 jobs 表，进度与草稿写 output_json；对话框关掉、切页、去干别的都不影响。
//
// 不在这里做「写入」：草稿要人看过再覆盖，写入仍是 applySplit 的事。

import { randomUUID } from 'node:crypto';
import type {
  SplitBlock,
  SplitJobDetail,
  SplitSegmentDraft,
  SplitShotDraft,
  StartSplitJobInput,
  TaskStatus,
} from '../../shared/contract';
import { isDialogueMode, isPerformanceMode } from '../../shared/modes.mjs';
import { getDatabase } from '../core/db';
import { splitSegment } from './split';
import { reviewSplitCandidate, acceptSemanticReview } from './split-review';
import { assertSnapshotCurrent, loadSplitSnapshot, sealSplitSnapshot, snapshotIssue, splitSnapshotView } from './split-snapshots';

const running = new Map<string, AbortController>();

interface JobInput {
  snapshotId: string;
  durationTarget: number;
  count: number | null;
  performanceMode: StartSplitJobInput['performanceMode'];
  dialogueMode: StartSplitJobInput['dialogueMode'];
  combat: boolean;
  extraPrompt: string | null;
  blocks: SplitBlock[];
}

interface JobOutput {
  drafts?: SplitSegmentDraft[];
  errors?: Array<{ seq: number; message: string }>;
  total?: number;
  done?: number;
  applied?: boolean;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function readOutput(raw: unknown): JobOutput {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    return JSON.parse(raw) as JobOutput;
  } catch {
    return {};
  }
}

/** 同一集、同一档已经在后台拆的时候，不允许再起一个：两个都会去覆盖同一档 */
function findRunning(episodeId: string, durationTarget: number): string | null {
  const rows = getDatabase()
    .prepare(
      `SELECT id, input_json FROM jobs
        WHERE kind = 'shot_split' AND target_id = ? AND status IN ('queued', 'running')
        ORDER BY created_at DESC`,
    )
    .all(episodeId) as Array<{ id: string; input_json: string | null }>;
  for (const row of rows) {
    try {
      const input = JSON.parse(row.input_json ?? '{}') as { durationTarget?: number };
      if (Number(input.durationTarget) === durationTarget) return row.id;
    } catch {
      // 坏掉的旧记录忽略
    }
  }
  return null;
}

export function startSplitJob(input: StartSplitJobInput): { jobId: string } {
  const episodeId = String(input.episodeId ?? '');
  const durationTarget = Number(input.durationTarget);
  const performanceMode = input.performanceMode ?? 'normal';
  const dialogueMode = input.dialogueMode ?? 'locked';
  const combat = Boolean(input.combat);
  const extraPrompt = String(input.extraPrompt ?? '').trim() || null;

  if (!isPerformanceMode(performanceMode)) throw new Error('表演模式不合法');
  if (!isDialogueMode(dialogueMode)) throw new Error('台词模式不合法');

  if (!input.snapshotId || !input.facts) throw new Error('请先分析并预览剧情规划，再开始生成镜头');
  const existing = findRunning(episodeId, durationTarget);
  if (existing) throw new Error('这一档已经在后台拆了，去「任务」里看进度');
  const db = getDatabase();
  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  const payload = db.transaction((): JobInput => {
    const snapshot = sealSplitSnapshot(input.snapshotId!, input.facts);
    if (snapshot.episodeId !== episodeId || snapshot.durationTarget !== durationTarget || snapshot.performanceMode !== performanceMode || snapshot.dialogueMode !== dialogueMode || snapshot.combat !== combat || snapshot.extraPrompt !== extraPrompt) {
      throw new Error('生成参数与已预览的规划不同，请重新分析');
    }
    if (input.llm && (input.llm.providerId !== snapshot.llm.providerId || input.llm.model?.trim() !== snapshot.llm.model)) throw new Error('所选模型与已预览的规划不同，请重新分析');
    if (snapshot.priorContext && (input.inheritPrevious !== false) !== snapshot.priorContext.enabled) throw new Error('前集承接选项与已预览的规划不同，请重新分析');
    if (snapshot.grouping && (input.count ?? null) !== snapshot.grouping.requestedCount) throw new Error('期望段数与已预览的规划不同，请重新分析');
    const frozen: JobInput = { snapshotId: snapshot.id, durationTarget, count: snapshot.blocks.length,
      performanceMode, dialogueMode, combat, extraPrompt, blocks: snapshot.blocks };
    db.prepare(`INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
      status, progress, input_json, output_json, created_at, started_at)
      VALUES (?, ?, ?, 'episode', ?, 'shot_split', ?, 'running', 0, ?, ?, ?, ?)`).run(
      jobId, snapshot.projectId, episodeId, episodeId, `${episodeId}:split:${snapshot.id}`,
      JSON.stringify(frozen), JSON.stringify({ drafts: [], errors: [], total: frozen.blocks.length, done: 0 }), now, now,
    );
    return frozen;
  })();

  const controller = new AbortController();
  running.set(jobId, controller);
  void runJob(jobId, episodeId, payload, controller.signal);
  return { jobId };
}

async function runJob(
  jobId: string,
  episodeId: string,
  input: JobInput,
  signal: AbortSignal,
): Promise<void> {
  const db = getDatabase();
  const drafts: SplitSegmentDraft[] = [];
  const errors: Array<{ seq: number; message: string }> = [];
  const total = input.blocks.length;

  const save = (done: number, progress: number): void => {
    db.prepare('UPDATE jobs SET progress = ?, output_json = ? WHERE id = ?').run(
      Math.max(0, Math.min(100, Math.round(progress))),
      JSON.stringify({ drafts, errors, total, done }),
      jobId,
    );
  };

  try {
    for (let index = 0; index < total; index += 1) {
      if (signal.aborted) break;
      const block = input.blocks[index];
      try {
        const draft = await splitSegment(
          {
            episodeId,
            snapshotId: input.snapshotId,
            seq: block.index,
            text: block.text,
            durationTarget: input.durationTarget,
            carryIn: null,
            performanceMode: input.performanceMode,
            dialogueMode: input.dialogueMode,
            combat: input.combat,
            extraPrompt: input.extraPrompt,
          },
          { signal, review: false },
        );
        drafts.push(draft);
      } catch (cause) {
        // 取消不是「这段失败」：直接跳出，下面按 cancelled 记账
        if (signal.aborted) break;
        errors.push({ seq: block.index, message: errorText(cause).slice(0, 300) });
      }
      save(drafts.length + errors.length, ((index + 1) / total) * 100);
    }

    const now = Date.now();
    if (signal.aborted) {
      db.prepare(
        `UPDATE jobs SET status = 'cancelled', finished_at = ?, error_message = ? WHERE id = ?`,
      ).run(now, '已取消', jobId);
      return;
    }
    if (drafts.length === 0) {
      const first = errors[0]?.message ?? '没有生成任何段落';
      db.prepare(
        `UPDATE jobs SET status = 'failed', finished_at = ?, error_message = ? WHERE id = ?`,
      ).run(now, first.slice(0, 500), jobId);
      return;
    }
    save(total, 100);
    db.prepare(
      `UPDATE jobs SET status = 'succeeded', progress = 100, finished_at = ?, output_json = ? WHERE id = ?`,
    ).run(
      now,
      JSON.stringify({ drafts, errors, total, done: total, applied: false }),
      jobId,
    );
  } catch (cause) {
    const now = Date.now();
    if (signal.aborted) {
      db.prepare(
        `UPDATE jobs SET status = 'cancelled', finished_at = ?, error_message = ? WHERE id = ?`,
      ).run(now, '已取消', jobId);
    } else {
      db.prepare(
        `UPDATE jobs SET status = 'failed', finished_at = ?, error_message = ? WHERE id = ?`,
      ).run(now, errorText(cause).slice(0, 500), jobId);
    }
  } finally {
    running.delete(jobId);
  }
}

export function cancelSplitJob(jobId: string): void {
  const controller = running.get(jobId);
  if (controller) {
    controller.abort();
    return;
  }
  // 应用重启后 running 表是空的，但库里可能还留着「运行中」的记录：
  // 直接收尾，别让任务页永远转圈
  const db = getDatabase();
  const row = db.prepare(`SELECT status FROM jobs WHERE id = ? AND kind = 'shot_split'`).get(jobId) as
    | { status: TaskStatus }
    | undefined;
  if (!row) throw new Error('这个任务不存在');
  if (row.status === 'running' || row.status === 'queued') {
    db.prepare(
      `UPDATE jobs SET status = 'cancelled', finished_at = ?, error_message = '已取消' WHERE id = ?`,
    ).run(Date.now(), jobId);
  }
}

export function getSplitJob(jobId: string): SplitJobDetail {
  const row = getDatabase()
    .prepare(
      `SELECT j.id, j.status, j.progress, j.episode_id, j.input_json, j.output_json,
              e.seq AS episode_seq, e.title AS episode_title
         FROM jobs j JOIN episodes e ON e.id = j.episode_id
        WHERE j.id = ? AND j.kind = 'shot_split'`,
    )
    .get(jobId) as
    | {
        id: string;
        status: TaskStatus;
        progress: number;
        episode_id: string;
        input_json: string | null;
        output_json: string | null;
        episode_seq: number;
        episode_title: string;
      }
    | undefined;
  if (!row) throw new Error('这个拆镜任务不存在');

  const input = JSON.parse(row.input_json ?? '{}') as Partial<JobInput>;
  const output = readOutput(row.output_json);
  const snapshot = input.snapshotId ? loadSplitSnapshot(input.snapshotId, true) : null;
  return {
    snapshot: snapshot ? splitSnapshotView(snapshot) : null,
    sourceIssue: snapshot ? snapshotIssue(snapshot) : '这是未记录剧情依据的旧任务，请重新分析；旧草稿可查看。',
    id: row.id,
    status: row.status,
    progress: row.progress,
    episodeId: row.episode_id,
    episodeSeq: row.episode_seq,
    episodeTitle: row.episode_title,
    durationTarget: Number(input.durationTarget ?? 30),
    blocks: Array.isArray(input.blocks) ? input.blocks : [],
    drafts: reviveDrafts(output.drafts),
    errors: Array.isArray(output.errors) ? output.errors : [],
    performanceMode: input.performanceMode ?? 'normal',
    dialogueMode: input.dialogueMode ?? 'locked',
    combat: Boolean(input.combat),
    extraPrompt: input.extraPrompt ?? null,
    applied: output.applied === true,
  };
}

/** 单段重试只接受任务身份，不能由界面带入另一版原文或生成参数。 */
export async function retrySplitJob(jobId: string, seq: number): Promise<SplitJobDetail> {
  const db = getDatabase();
  const job = getSplitJob(jobId);
  if (running.has(jobId) || job.status === 'running' || job.status === 'queued') throw new Error('任务仍在运行，请完成或取消后再重试');
  if (!job.snapshot || job.sourceIssue) throw new Error(job.sourceIssue ?? '请重新分析剧情');
  const snapshot = loadSplitSnapshot(job.snapshot.id, true);
  assertSnapshotCurrent(snapshot);
  const block = snapshot.blocks.find((item) => item.index === seq);
  if (!block) throw new Error('这一段不属于本次任务');
  const controller = new AbortController();
  running.set(jobId, controller);
  const output: JobOutput = { drafts: job.drafts.filter((item) => item.seq !== seq), errors: job.errors.filter((item) => item.seq !== seq), total: snapshot.blocks.length, applied: false };
  db.prepare("UPDATE jobs SET status = 'running', output_json = ?, error_message = NULL, finished_at = NULL WHERE id = ?").run(JSON.stringify(output), jobId);
  try {
    const draft = await splitSegment({ snapshotId: snapshot.id, episodeId: snapshot.episodeId, seq, text: block.text,
      durationTarget: snapshot.durationTarget, carryIn: null, performanceMode: snapshot.performanceMode, dialogueMode: snapshot.dialogueMode, combat: snapshot.combat, extraPrompt: snapshot.extraPrompt,
    }, { signal: controller.signal, review: false });
    output.drafts!.push(draft);
    output.drafts!.sort((a, b) => a.seq - b.seq);
  } catch (cause) {
    output.errors!.push({ seq, message: errorText(cause).slice(0, 500) });
  } finally {
    output.done = output.drafts!.length + output.errors!.length;
    const status = controller.signal.aborted ? 'cancelled' : output.drafts!.length ? 'succeeded' : 'failed';
    db.prepare('UPDATE jobs SET status = ?, progress = ?, output_json = ?, finished_at = ? WHERE id = ?').run(status, Math.round(output.done / snapshot.blocks.length * 100), JSON.stringify(output), Date.now(), jobId);
    running.delete(jobId);
  }
  return getSplitJob(jobId);
}

/** 复用主进程保存的草稿，只调用审阅；失败或取消也不丢失镜头。 */
export async function retrySplitReview(jobId: string, seq: number): Promise<SplitJobDetail> {
  const job = getSplitJob(jobId);
  if (running.has(jobId) || ['running', 'queued'].includes(job.status)) throw new Error('任务仍在运行，请完成或取消后再审阅');
  if (!job.snapshot || job.sourceIssue) throw new Error(job.sourceIssue ?? '请重新分析剧情');
  const snapshot = loadSplitSnapshot(job.snapshot.id, true);
  assertSnapshotCurrent(snapshot);
  const draft = job.drafts.find(item => item.seq === seq);
  if (!draft) throw new Error('没有可审阅的镜头草稿，请先生成');
  const controller = new AbortController();
  running.set(jobId, controller);
  const output: JobOutput = { drafts: job.drafts, errors: job.errors, total: job.blocks.length, done: job.drafts.length + job.errors.length, applied: false };
  const db = getDatabase();
  db.prepare("UPDATE jobs SET status = 'running', error_message = NULL, finished_at = NULL WHERE id = ?").run(jobId);
  try {
    draft.review = await reviewSplitCandidate(snapshot, draft, controller.signal);
    output.errors = job.errors.filter(item => item.seq !== seq);
  } catch (cause) {
    output.errors = [...job.errors.filter(item => item.seq !== seq), { seq, message: errorText(cause).slice(0, 500) }];
  } finally {
    db.prepare('UPDATE jobs SET status = ?, output_json = ?, finished_at = ? WHERE id = ?').run(controller.signal.aborted ? 'cancelled' : 'succeeded', JSON.stringify(output), Date.now(), jobId);
    running.delete(jobId);
  }
  return getSplitJob(jobId);
}

export function acceptSplitReview(jobId: string, seq: number, reviewId: string, note: string): SplitJobDetail {
  const job = getSplitJob(jobId);
  if (running.has(jobId) || ['running', 'queued'].includes(job.status)) throw new Error('任务仍在运行，请等待完成');
  if (!job.snapshot || job.sourceIssue) throw new Error(job.sourceIssue ?? '请重新分析剧情');
  const draft = job.drafts.find(item => item.seq === seq);
  if (!draft || draft.review?.id !== reviewId) throw new Error('审阅记录已改变，请重新核对');
  draft.review = acceptSemanticReview(loadSplitSnapshot(job.snapshot.id, true), draft, reviewId, note);
  const db = getDatabase();
  const raw = db.prepare('SELECT output_json FROM jobs WHERE id = ?').get(jobId) as { output_json: string };
  db.prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(JSON.stringify({ ...readOutput(raw.output_json), drafts: job.drafts }), jobId);
  return getSplitJob(jobId);
}

/**
 * 老任务（2026-11-03 之前的拆镜）的草稿里没有 cast / missing 两个字段。
 * 读出来时补齐成空数组，界面不必处处判空；字段本身是可选新增，不是数据损坏。
 */
function reviveDrafts(list: unknown): SplitSegmentDraft[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const shots = Array.isArray(item.shots) ? item.shots : [];
    return {
      ...(item as unknown as SplitSegmentDraft),
      missing: namesOf(item.missing),
      shots: shots.map((shotRaw) => {
        const shot = (shotRaw ?? {}) as Record<string, unknown>;
        return { ...(shot as unknown as SplitShotDraft), cast: namesOf(shot.cast) };
      }),
    };
  });
}

function namesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function markSplitJobApplied(jobId: string): void {
  const db = getDatabase();
  const row = db
    .prepare(`SELECT output_json FROM jobs WHERE id = ? AND kind = 'shot_split'`)
    .get(jobId) as { output_json: string | null } | undefined;
  if (!row) throw new Error('这个拆镜任务不存在');
  const output = readOutput(row.output_json);
  db.prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(
    JSON.stringify({ ...output, applied: true }),
    jobId,
  );
}
