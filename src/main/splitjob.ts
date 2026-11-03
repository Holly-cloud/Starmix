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
} from '../shared/contract';
import { isDialogueMode, isPerformanceMode } from '../shared/modes.mjs';
import { getDatabase } from './db';
import { prepareSplit, splitSegment } from './split';

const running = new Map<string, AbortController>();

interface JobInput {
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

  // 先按同样的参数切一次：段数与默认值以主进程这份为准，不信任界面传来的形状
  const plan = prepareSplit(episodeId, durationTarget, input.count ?? null);
  const existing = findRunning(episodeId, durationTarget);
  if (existing) throw new Error('这一档已经在后台拆了，去「任务」里看进度');

  const db = getDatabase();
  const episode = db
    .prepare('SELECT seq, title, project_id FROM episodes WHERE id = ?')
    .get(episodeId) as { seq: number; title: string; project_id: string } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  const payload: JobInput = {
    durationTarget,
    count: input.count ?? null,
    performanceMode,
    dialogueMode,
    combat,
    extraPrompt,
    blocks: plan.blocks,
  };

  db.prepare(
    `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
                       status, progress, input_json, output_json, created_at, started_at)
     VALUES (?, ?, ?, 'episode', ?, 'shot_split', ?, 'running', 0, ?, ?, ?, ?)`,
  ).run(
    jobId,
    episode.project_id,
    episodeId,
    episodeId,
    `${episodeId}:split:${durationTarget}:${now}:${randomUUID().slice(0, 8)}`,
    JSON.stringify(payload),
    JSON.stringify({ drafts: [], errors: [], total: plan.blocks.length, done: 0 }),
    now,
    now,
  );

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
  let carryIn: string | null = null;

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
            seq: block.index,
            text: block.text,
            durationTarget: input.durationTarget,
            carryIn,
            performanceMode: input.performanceMode,
            dialogueMode: input.dialogueMode,
            combat: input.combat,
            extraPrompt: input.extraPrompt,
          },
          { signal },
        );
        drafts.push(draft);
        if (draft.carryOut) carryIn = draft.carryOut;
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
  return {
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
