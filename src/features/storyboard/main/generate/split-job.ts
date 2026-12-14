// 后台拆镜：把原来在对话框里逐段跑的循环搬到主进程。
//
// 这样做的唯一理由：拆 6–11 段要好几分钟，人不能一直被一个弹窗按在椅子上。
// 任务状态写 jobs 表，进度与草稿写 output_json；对话框关掉、切页、去干别的都不影响。
//
// 段落生成结束后这里直接落库（新建一套，旧套保留）：可写入的段落先存入，
// 失败或不合格的段落留在任务记录里，不用再去任务里点「写入分镜」。

import { randomUUID } from 'node:crypto';
import type {
  SplitApplyResult,
  SplitBlock,
  SplitCheckResult,
  SplitEngineId,
  SplitExtensionSelection,
  SplitJobDetail,
  SplitJobRun,
  SplitRunStage,
  SplitSegmentDraft,
  SplitSegmentRun,
  SplitShotDraft,
  SplitItemInput,
  StartSplitJobInput,
  TaskStatus,
} from '../../../../platform/contract';
import { isDialogueMode, isPerformanceMode } from '../plan/modes.mjs';
import { isDraftWritable } from './split.mjs';
import { assertSplitTarget, engineAllowsCombat } from '../plan/engines.mjs';
import { getDatabase } from '../../../../platform/core/db';
import { loadConfig } from '../../../../platform/config/config';
import { applySplitChecked } from '../check/split-check';
import { insertSplitItemIntoSegmentSet } from '../store/apply';
import { splitSegment } from './generate';
import { prepareSplitSnapshot } from '../plan/split-plan';
import { assertSnapshotCurrent, loadSplitSnapshot, sealSplitSnapshot, snapshotIssue, splitSnapshotView } from '../store/split-snapshots';
import type { SplitRunSnapshot } from '../store/split-snapshots';

const running = new Map<string, AbortController>();

interface JobInput {
  snapshotId: string;
  engine: SplitEngineId;
  extensions: SplitExtensionSelection;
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
  applyResult?: SplitApplyResult | null;
  applyError?: string | null;
  /** 每段运行留痕；老任务没有，读出来按空处理 */
  runs?: SplitSegmentRun[];
  stage?: SplitRunStage;
  concurrency?: number;
  startedAt?: number;
  planning?: { stage: 'requesting' | 'receiving' | 'checking'; receivedChars: number; startedAt: number } | null;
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
function findRunning(episodeId: string, durationTarget: number, engine: SplitEngineId): string | null {
  const rows = getDatabase()
    .prepare(
      `SELECT id, input_json FROM jobs
        WHERE kind = 'shot_split' AND target_id = ? AND status IN ('queued', 'running')
        ORDER BY created_at DESC`,
    )
    .all(episodeId) as Array<{ id: string; input_json: string | null }>;
  for (const row of rows) {
    try {
      const input = JSON.parse(row.input_json ?? '{}') as { durationTarget?: number; engine?: SplitEngineId };
      if (Number(input.durationTarget) === durationTarget && (input.engine ?? 'classic') === engine) return row.id;
    } catch {
      // 坏掉的旧记录忽略
    }
  }
  return null;
}

/** 密封快照并核对生成参数；两条入口（先规划 / 已预览）共用同一套约束 */
function freezeJobInput(
  snapshot: SplitRunSnapshot,
  opts: {
    episodeId: string;
    engine: SplitEngineId;
    extensions: SplitExtensionSelection;
    durationTarget: number;
    performanceMode: StartSplitJobInput['performanceMode'];
    dialogueMode: StartSplitJobInput['dialogueMode'];
    combat: boolean;
    extraPrompt: string | null;
    llm?: StartSplitJobInput['llm'];
    inheritPrevious?: boolean;
    count?: number | null;
  },
): JobInput {
  if (snapshot.episodeId !== opts.episodeId || snapshot.engine !== opts.engine || snapshot.durationTarget !== opts.durationTarget || snapshot.performanceMode !== opts.performanceMode || snapshot.dialogueMode !== opts.dialogueMode || snapshot.combat !== opts.combat || snapshot.extraPrompt !== opts.extraPrompt) {
    throw new Error('生成参数与已预览的规划不同，请重新分析');
  }
  if ((snapshot.extensions.genre ?? null) !== (opts.extensions.genre ?? null)
    || JSON.stringify([...snapshot.extensions.modules].sort()) !== JSON.stringify([...opts.extensions.modules].sort())) {
    throw new Error('专项选择与已预览的规划不同，请重新分析');
  }
  if (opts.llm && (opts.llm.providerId !== snapshot.llm.providerId || opts.llm.model?.trim() !== snapshot.llm.model)) throw new Error('所选模型与已预览的规划不同，请重新分析');
  if (snapshot.priorContext && (opts.inheritPrevious !== false) !== snapshot.priorContext.enabled) throw new Error('前集承接选项与已预览的规划不同，请重新分析');
  if (snapshot.grouping && (opts.count ?? null) !== snapshot.grouping.requestedCount) throw new Error('期望段数与已预览的规划不同，请重新分析');
  return { snapshotId: snapshot.id, engine: snapshot.engine,
    extensions: { genre: snapshot.extensions.genre, modules: [...snapshot.extensions.modules] },
    durationTarget: opts.durationTarget, count: snapshot.blocks.length,
    performanceMode: opts.performanceMode, dialogueMode: opts.dialogueMode, combat: opts.combat, extraPrompt: opts.extraPrompt, blocks: snapshot.blocks };
}

export function startSplitJob(input: StartSplitJobInput): { jobId: string } {
  const episodeId = String(input.episodeId ?? '');
  const engine = input.engine ?? loadConfig().split.engine;
  const engineDef = assertSplitTarget(engine, Number(input.durationTarget));
  const durationTarget = Number(input.durationTarget);
  const extensions = engine === 'classic'
    ? { genre: null, modules: [] }
    : {
        genre: input.extensions?.genre ?? null,
        modules: Array.isArray(input.extensions?.modules)
          ? [...new Set(input.extensions.modules.filter((item): item is string => typeof item === 'string'))]
          : [],
      };
  const performanceMode = input.performanceMode ?? 'normal';
  const dialogueMode = input.dialogueMode ?? 'locked';
  const combat = Boolean(input.combat);
  const extraPrompt = String(input.extraPrompt ?? '').trim() || null;

  if (!isPerformanceMode(performanceMode)) throw new Error('表演模式不合法');
  if (!isDialogueMode(dialogueMode)) throw new Error('台词模式不合法');
  if (combat && !engineAllowsCombat(engine)) throw new Error(`${engineDef.label}首版不含武戏设置`);

  const existing = findRunning(episodeId, durationTarget, engine);
  if (existing) throw new Error('这一档已经在后台拆了，去「任务」里看进度');
  const db = getDatabase();
  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  const opts = { episodeId, engine, extensions, durationTarget, performanceMode, dialogueMode, combat, extraPrompt, llm: input.llm, inheritPrevious: input.inheritPrevious, count: input.count };

  // 规划也进后台：先建任务立即返回，对话框不再压着人等那几分钟的规划调用
  if (input.analyze) {
    const episode = db.prepare('SELECT project_id FROM episodes WHERE id = ?').get(episodeId) as { project_id: string } | undefined;
    if (!episode) throw new Error('这一集不存在');
    db.prepare(`INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
      status, progress, input_json, output_json, created_at, started_at)
      VALUES (?, ?, ?, 'episode', ?, 'shot_split', ?, 'running', 0, ?, ?, ?, ?)`).run(
      jobId, episode.project_id, episodeId, episodeId, `${episodeId}:split:pending:${jobId}`,
      JSON.stringify({ engine, extensions, durationTarget, count: input.count, performanceMode, dialogueMode, combat, extraPrompt, blocks: [] }),
      JSON.stringify({ drafts: [], errors: [], total: 0, done: 0, runs: [], stage: 'planning', concurrency: loadConfig().general.concurrency, startedAt: now, planning: { stage: 'requesting', receivedChars: 0, startedAt: now } }),
      now, now,
    );
    const controller = new AbortController();
    running.set(jobId, controller);
    void runAnalysisThenJob(jobId, { ...input, ...opts }, controller.signal);
    return { jobId };
  }

  if (!input.snapshotId || !input.facts) throw new Error('请先分析并预览剧情规划，再开始生成镜头');
  const payload = db.transaction((): JobInput => {
    const snapshot = sealSplitSnapshot(input.snapshotId!, input.facts);
    const frozen = freezeJobInput(snapshot, opts);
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

/** 后台先跑剧情规划，密封后接逐段生成；规划失败/取消按任务失败/取消收尾 */
async function runAnalysisThenJob(jobId: string, input: StartSplitJobInput, signal: AbortSignal): Promise<void> {
  const db = getDatabase();
  const planStartedAt = Date.now();
  const writePlanning = (stage: 'requesting' | 'receiving' | 'checking', receivedChars: number): void => {
    const row = db.prepare('SELECT output_json FROM jobs WHERE id = ?').get(jobId) as { output_json: string | null } | undefined;
    const output = readOutput(row?.output_json);
    db.prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(
      JSON.stringify({ ...output, stage: 'planning', planning: { stage, receivedChars, startedAt: planStartedAt } }),
      jobId,
    );
  };
  try {
    const view = await prepareSplitSnapshot({ ...input, requestId: `jobreq_${jobId}` }, {
      signal,
      onProgress: (progress) => writePlanning(progress.stage, progress.receivedChars),
    });
    if (signal.aborted) throw new Error('已取消');
    const episodeId = String(input.episodeId);
    const payload = db.transaction((): JobInput => {
      const snapshot = sealSplitSnapshot(view.id, view.facts);
      const frozen = freezeJobInput(snapshot, {
        episodeId, engine: input.engine ?? loadConfig().split.engine,
        extensions: { genre: input.extensions?.genre ?? null, modules: input.extensions?.modules ?? [] },
        durationTarget: Number(input.durationTarget), performanceMode: input.performanceMode ?? 'normal',
        dialogueMode: input.dialogueMode ?? 'locked', combat: Boolean(input.combat), extraPrompt: String(input.extraPrompt ?? '').trim() || null,
        llm: input.llm, inheritPrevious: input.inheritPrevious, count: input.count,
      });
      db.prepare('UPDATE jobs SET input_json = ?, request_key = ? WHERE id = ?').run(JSON.stringify(frozen), `${episodeId}:split:${snapshot.id}`, jobId);
      return frozen;
    })();
    db.prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(
      JSON.stringify({ drafts: [], errors: [], total: payload.blocks.length, done: 0, runs: [], stage: 'generating', concurrency: loadConfig().general.concurrency, startedAt: Date.now(), planning: null }),
      jobId,
    );
    await runJob(jobId, episodeId, payload, signal);
  } catch (cause) {
    const cancelled = signal.aborted;
    db.prepare('UPDATE jobs SET status = ?, finished_at = ?, error_message = ? WHERE id = ?').run(
      cancelled ? 'cancelled' : 'failed', Date.now(), cancelled ? '已取消' : errorText(cause).slice(0, 500), jobId,
    );
  } finally {
    running.delete(jobId);
  }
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
  const startedAt = Date.now();
  const concurrency = Math.min(loadConfig().general.concurrency, total);
  // 与 blocks 同序，worker 用下标直接取，不必按 seq 查找
  const runs: SplitSegmentRun[] = input.blocks.map((block) => ({
    seq: block.index,
    preview: block.preview,
    status: 'queued',
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    contentChars: 0,
    reasoningChars: 0,
    attempts: 0,
    problem: null,
  }));
  let stage: SplitRunStage = 'generating';
  let done = 0;

  const save = (progress: number): void => {
    // 并行完成顺序不定，就地按段号排好：中间态与终态写的是同一个数组，界面与单段重试都依赖这个顺序
    drafts.sort((a, b) => a.seq - b.seq);
    errors.sort((a, b) => a.seq - b.seq);
    db.prepare('UPDATE jobs SET progress = ?, output_json = ? WHERE id = ?').run(
      Math.max(0, Math.min(100, Math.round(progress))),
      JSON.stringify({ drafts, errors, total, done, runs, stage, concurrency, startedAt }),
      jobId,
    );
  };

  try {
    let cursor = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        if (signal.aborted) return;
        const index = cursor;
        cursor += 1;
        if (index >= total) return;
        const block = input.blocks[index];
        const run = runs[index];
        const priorAttempts = run.attempts;
        run.status = 'running';
        run.startedAt = Date.now();
        run.attempts = priorAttempts + 1;
        save((done / total) * 100);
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
            {
              signal,
              onAttempt: (attempt) => {
                run.attempts = priorAttempts + attempt;
              },
              onUsage: (usage) => {
                run.contentChars = usage.contentChars;
                run.reasoningChars = usage.reasoningChars;
              },
            },
          );
          drafts.push(draft);
          run.status = 'done';
          run.problem = draft.problem;
        } catch (cause) {
          // 取消不是「这段失败」：退回排队并收工，下面按 cancelled 记账
          if (signal.aborted) {
            run.status = 'queued';
            run.startedAt = null;
            return;
          }
          errors.push({ seq: block.index, message: errorText(cause).slice(0, 300) });
          run.status = 'failed';
        }
        run.finishedAt = Date.now();
        run.durationMs = run.finishedAt - (run.startedAt ?? run.finishedAt);
        done += 1;
        save((done / total) * 100);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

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
    // 可写入的段落直接落库；失败或不合格的留在任务里，不再等人确认。
    // 落库失败不回滚生成结果——草稿仍在，确认页还能手动写入。
    let applyResult: SplitApplyResult | null = null;
    let applyError: string | null = null;
    const writable = drafts.filter(isDraftWritable).sort((a, b) => a.seq - b.seq);
    if (writable.length > 0) {
      const partial = writable.length < total;
      stage = 'checking';
      save(100);
      try {
        applyResult = await applySplitChecked({
          snapshotId: input.snapshotId,
          episodeId,
          durationTarget: input.durationTarget,
          mode: 'new',
          label: partial ? `草稿（${writable.length}/${total} 段）` : null,
          allowPartial: partial,
          items: writable,
          signal,
        });
      } catch (cause) {
        // 取消要按「任务被取消」收尾，不能记成「生成成功、落库失败」
        if (signal.aborted) throw cause;
        applyError = errorText(cause).slice(0, 300);
      }
    }
    stage = 'done';
    done = total;
    db.prepare(
      `UPDATE jobs SET status = 'succeeded', progress = 100, finished_at = ?, output_json = ? WHERE id = ?`,
    ).run(
      Date.now(),
      JSON.stringify({ drafts, errors, total, done, runs, stage, concurrency, startedAt, applied: applyResult !== null, applyResult, applyError }),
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
    runs: Array.isArray(output.runs) ? output.runs : [],
    engine: input.engine ?? 'classic',
    extensions: input.extensions ?? { genre: null, modules: [] },
    performanceMode: input.performanceMode ?? 'normal',
    dialogueMode: input.dialogueMode ?? 'locked',
    combat: Boolean(input.combat),
    extraPrompt: input.extraPrompt ?? null,
    applied: output.applied === true,
    applyResult: readApplyResult(output.applyResult),
    applyError: typeof output.applyError === 'string' ? output.applyError : null,
  };
}

/**
 * 运行面板轮询用的轻量运行态：只读 jobs 一行，不加载快照、不带草稿全文。
 * getSplitJob 会把整份快照（原文、坐标、事实、资产）都发过去，每秒拉一次太重。
 */
export function getSplitJobRun(jobId: string): SplitJobRun {
  const row = getDatabase()
    .prepare(
      `SELECT id, status, progress, input_json, output_json, created_at, started_at, finished_at
         FROM jobs WHERE id = ? AND kind = 'shot_split'`,
    )
    .get(jobId) as
    | {
        id: string;
        status: TaskStatus;
        progress: number;
        input_json: string | null;
        output_json: string | null;
        created_at: number;
        started_at: number | null;
        finished_at: number | null;
      }
    | undefined;
  if (!row) throw new Error('这个拆镜任务不存在');
  const input = JSON.parse(row.input_json ?? '{}') as Partial<JobInput>;
  const output = readOutput(row.output_json);
  const active = row.status === 'running' || row.status === 'queued';
  return {
    jobId: row.id,
    // 规划密封前 input_json 里还没有快照；面板用它对齐 split:<snapshotId>:<seq> 的流
    snapshotId: typeof input.snapshotId === 'string' ? input.snapshotId : null,
    status: row.status,
    // 老任务没记阶段：还在跑就当生成中，已结束就当收尾完成
    stage: output.stage ?? (active ? 'generating' : 'done'),
    progress: row.progress,
    total: output.total ?? (Array.isArray(input.blocks) ? input.blocks.length : 0),
    done: output.done ?? 0,
    concurrency: output.concurrency ?? 1,
    startedAt: row.started_at ?? row.created_at,
    finishedAt: row.finished_at,
    runs: Array.isArray(output.runs) ? output.runs : [],
    planning: output.planning ?? null,
  };
}

/** 老任务的 output 里没有 applyResult；只有形状完整才交给界面 */
function readApplyResult(raw: unknown): SplitApplyResult | null {
  const item = (raw ?? {}) as Partial<SplitApplyResult>;
  if (typeof item.setId !== 'string' || typeof item.setLabel !== 'string') return null;
  return {
    durationTarget: Number(item.durationTarget ?? 0),
    created: Number(item.created ?? 0),
    setId: item.setId,
    setLabel: item.setLabel,
    setSeq: Number(item.setSeq ?? 0),
    deleted: Number(item.deleted ?? 0),
    deletedVideos: Number(item.deletedVideos ?? 0),
    check: readCheckResult(item.check),
  };
}

/** 老任务的 output 里没有 check；缺字段按「没有待判名字」处理 */
function readCheckResult(raw: unknown): SplitCheckResult {
  const empty: SplitCheckResult = { status: 'skipped', matched: [], unresolved: [], warning: null };
  if (!raw || typeof raw !== 'object') return empty;
  const item = raw as Partial<SplitCheckResult>;
  return {
    status: item.status === 'ok' || item.status === 'failed' ? item.status : 'skipped',
    matched: Array.isArray(item.matched)
      ? item.matched.filter(
          (match) =>
            match &&
            typeof match.name === 'string' &&
            typeof match.assetId === 'string' &&
            typeof match.assetName === 'string',
        )
      : [],
    unresolved: Array.isArray(item.unresolved)
      ? item.unresolved.filter((name): name is string => typeof name === 'string')
      : [],
    warning: typeof item.warning === 'string' ? item.warning : null,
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
  const runs: SplitSegmentRun[] = snapshot.blocks.map((item) => {
    const prior = job.runs.find((run) => run.seq === item.index);
    return prior
      ? { ...prior, preview: prior.preview || item.preview }
      : { seq: item.index, preview: item.preview, status: 'queued', startedAt: null, finishedAt: null, durationMs: null,
          contentChars: 0, reasoningChars: 0, attempts: 0, problem: null };
  });
  const run = runs.find((item) => item.seq === seq)!;
  const output: JobOutput = { drafts: job.drafts.filter((item) => item.seq !== seq), errors: job.errors.filter((item) => item.seq !== seq), total: snapshot.blocks.length, applied: false, runs, stage: 'generating', concurrency: 1, startedAt: Date.now() };
  const priorAttempts = run.attempts;
  run.status = 'running';
  run.startedAt = Date.now();
  run.attempts = priorAttempts + 1;
  run.problem = null;
  db.prepare("UPDATE jobs SET status = 'running', output_json = ?, error_message = NULL, finished_at = NULL WHERE id = ?").run(JSON.stringify(output), jobId);
  try {
    const draft = await splitSegment({ snapshotId: snapshot.id, episodeId: snapshot.episodeId, seq, text: block.text,
      durationTarget: snapshot.durationTarget, carryIn: null, performanceMode: snapshot.performanceMode, dialogueMode: snapshot.dialogueMode, combat: snapshot.combat, extraPrompt: snapshot.extraPrompt,
    }, { signal: controller.signal,
      onAttempt: (attempt) => { run.attempts = priorAttempts + attempt; },
      onUsage: (usage) => { run.contentChars = usage.contentChars; run.reasoningChars = usage.reasoningChars; } });
    output.drafts!.push(draft);
    output.drafts!.sort((a, b) => a.seq - b.seq);
    run.status = 'done';
    run.problem = draft.problem;
  } catch (cause) {
    output.errors!.push({ seq, message: errorText(cause).slice(0, 500) });
    run.status = controller.signal.aborted ? 'queued' : 'failed';
  } finally {
    if (controller.signal.aborted) {
      run.startedAt = null;
      run.finishedAt = null;
      run.durationMs = null;
    } else {
      run.finishedAt = Date.now();
      run.durationMs = run.finishedAt - (run.startedAt ?? run.finishedAt);
    }
    output.done = output.drafts!.length + output.errors!.length;
    output.stage = 'done';
    const status = controller.signal.aborted ? 'cancelled' : output.drafts!.length ? 'succeeded' : 'failed';
    db.prepare('UPDATE jobs SET status = ?, progress = ?, output_json = ?, finished_at = ? WHERE id = ?').run(status, Math.round(output.done / snapshot.blocks.length * 100), JSON.stringify(output), Date.now(), jobId);
    running.delete(jobId);
  }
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

/**
 * 分镜页补生成：只重跑当前套里缺的那一段，成功后按段号插回这一套。
 * 失败或不合格仍抛错，段落继续留在「待生成」里。
 */
export async function regenerateSetSegment(setId: string, sourceIndex: number): Promise<string> {
  const db = getDatabase();
  const set = db
    .prepare('SELECT id, episode_id, duration_target FROM segment_sets WHERE id = ?')
    .get(setId) as { id: string; episode_id: string; duration_target: number } | undefined;
  if (!set) throw new Error('这一套分镜不存在');
  const present = db.prepare('SELECT 1 FROM segments WHERE set_id = ? AND source_index = ?').get(setId, sourceIndex);
  if (present) throw new Error('这一段已经存在，不用重新生成');
  const row = db
    .prepare('SELECT split_snapshot_id FROM segments WHERE set_id = ? AND split_snapshot_id IS NOT NULL LIMIT 1')
    .get(setId) as { split_snapshot_id: string } | undefined;
  if (!row) throw new Error('这一套分镜没有剧情规划依据，请重新拆分');
  const snapshot = loadSplitSnapshot(row.split_snapshot_id, true);
  assertSnapshotCurrent(snapshot);
  if (snapshot.episodeId !== set.episode_id || snapshot.durationTarget !== set.duration_target) {
    throw new Error('这一套分镜与剧情规划不一致');
  }
  const block = snapshot.blocks.find((item) => item.index === sourceIndex);
  if (!block) throw new Error('这一段不属于本次剧情规划');

  const draft = await splitSegment(
    {
      snapshotId: snapshot.id,
      episodeId: snapshot.episodeId,
      seq: sourceIndex,
      text: block.text,
      durationTarget: snapshot.durationTarget,
      carryIn: null,
      performanceMode: snapshot.performanceMode,
      dialogueMode: snapshot.dialogueMode,
      combat: snapshot.combat,
      extraPrompt: snapshot.extraPrompt,
    },
    { signal: new AbortController().signal },
  );
  if (!isDraftWritable(draft)) throw new Error(draft.problem ?? '这一段没有通过校验，请再试一次');

  const item: SplitItemInput = {
    snapshotId: snapshot.id,
    sourceIndex: draft.sourceIndex,
    title: draft.title,
    durationTarget: draft.durationTarget,
    carryIn: draft.carryIn,
    carryOut: draft.carryOut,
    performanceMode: draft.performanceMode,
    dialogueMode: draft.dialogueMode,
    combat: draft.combat,
    promptVersion: draft.promptVersion,
    missing: draft.missing ?? [],
    combatBible: draft.combatBible,
    soundscape: draft.soundscape,
    music: draft.music,
    shots: draft.shots,
  };
  const segmentId = insertSplitItemIntoSegmentSet({ setId, item }).segmentId;
  syncJobDraftAfterRegenerate(snapshot.id, draft);
  return segmentId;
}

function syncJobDraftAfterRegenerate(snapshotId: string, draft: SplitSegmentDraft): void {
  const db = getDatabase();
  const job = db
    .prepare(
      `SELECT id, output_json FROM jobs
        WHERE kind = 'shot_split' AND json_extract(input_json, '$.snapshotId') = ?
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(snapshotId) as { id: string; output_json: string | null } | undefined;
  if (!job) return;
  const output = readOutput(job.output_json);
  const drafts = (output.drafts ?? []).filter((item) => item.seq !== draft.seq);
  drafts.push(draft);
  drafts.sort((a, b) => a.seq - b.seq);
  const errors = (output.errors ?? []).filter((item) => item.seq !== draft.seq);
  db.prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(
    JSON.stringify({ ...output, drafts, errors }),
    job.id,
  );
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
