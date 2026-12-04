// 任务页的数据来源：jobs 表 + 人话映射。
//
// 三种任务共用一张表：拆镜（shot_split）、视频（video_gen）、定妆图（image_gen）。
// 任务页不关心 request_key、target_type 这些内部字段，只认标题、状态、进度、能不能点。

import type { TaskBoard, TaskKind, TaskStatus, TaskView } from '../contract';
import { getDatabase } from '../core/db';

/** 业务域在组合根注册自己的取消函数；平台层不认识任何域。 */
export type TaskCanceller = (id: string) => void;

const cancellers = new Map<string, TaskCanceller>();

export function registerTaskCanceller(kind: string, cancel: TaskCanceller): void {
  cancellers.set(kind, cancel);
}

function cancellerOf(kind: string): TaskCanceller {
  const cancel = cancellers.get(kind);
  if (!cancel) throw new Error(`任务取消器未注册：${kind}`);
  return cancel;
}

interface JobRow {
  id: string;
  kind: TaskKind;
  status: TaskStatus;
  progress: number;
  episode_id: string | null;
  project_id: string;
  target_type: string;
  target_id: string | null;
  input_json: string | null;
  output_json: string | null;
  error_message: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  episode_seq: number | null;
  episode_title: string | null;
  segment_seq: number | null;
  segment_duration: number | null;
  asset_name: string | null;
  creation_canvas_id: string | null;
}

function parse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function clip(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function titleOf(row: JobRow, input: Record<string, unknown>): string {
  if (row.target_type === 'creation_canvas_node') {
    const node = typeof input.nodeTitle === 'string' ? input.nodeTitle : '生成节点';
    return `${node} · ${row.kind === 'image_gen' ? '图片' : '视频'}生成`;
  }
  const ep = row.episode_seq ? `第 ${row.episode_seq} 集` : '';
  if (row.kind === 'shot_split') {
    const target = Number(input.durationTarget ?? 0);
    return `${ep || '拆镜'}${target ? ` · ${target} 秒档拆镜` : ' · 拆镜'}`;
  }
  if (row.kind === 'video_gen') {
    return row.segment_seq ? `${ep} · 第 ${row.segment_seq} 段视频` : `${ep} · 视频`;
  }
  if (row.kind === 'image_gen') {
    return `${row.asset_name ?? '资产'} · 定妆图`;
  }
  return '任务';
}

function detailOf(row: JobRow, output: Record<string, unknown>): string | null {
  if (row.status === 'failed') {
    const reason = clip(row.error_message ?? '失败');
    return row.kind === 'video_gen' && typeof output.providerTaskId === 'string'
      ? `${reason} · 远端任务已提交，可找回原任务`
      : reason;
  }
  // 取消不需要再说一遍「已取消」：状态列已经写了；拆镜补一句停在哪一段
  if (row.status === 'cancelled') {
    if (row.kind === 'shot_split') {
      const done =
        (Array.isArray(output.drafts) ? output.drafts.length : 0) +
        (Array.isArray(output.errors) ? output.errors.length : 0);
      const total = Number(output.total ?? 0);
      return total > 0 ? `${done} / ${total} 段` : null;
    }
    return null;
  }
  if (row.kind === 'shot_split') {
    const drafts = (Array.isArray(output.drafts) ? output.drafts : []) as Array<{
      problem?: string | null;
      shots?: unknown[];
    }>;
    const errors = Array.isArray(output.errors) ? output.errors.length : 0;
    const total = Number(output.total ?? 0);
    if (row.status === 'succeeded') {
      // 合法草稿可以先保存；问题段与失败段分别留在任务摘要里，避免用户误以为整批都丢了
      const writable = drafts.filter((draft) => !draft.problem);
      const shots = writable.reduce(
        (sum, draft) => sum + (Array.isArray(draft.shots) ? draft.shots.length : 0),
        0,
      );
      const skipped = drafts.length - writable.length + errors;
      const applied = output.applied === true;
      const saved = output.applyResult as
        | { setLabel?: unknown; check?: { status?: unknown; matched?: unknown[] } }
        | null
        | undefined;
      const setLabel = typeof saved?.setLabel === 'string' ? saved.setLabel : null;
      const aliased = Array.isArray(saved?.check?.matched) ? saved.check.matched.length : 0;
      const checkFailed = saved?.check?.status === 'failed';
      return `${writable.length} 段 · ${shots} 镜${skipped > 0 ? ` · ${skipped} 段待处理` : ''}${
        applied ? ` · 已存入${setLabel ?? '分镜'}` : ''
      }${aliased > 0 ? ` · 资产名归并 ${aliased} 项` : ''}${checkFailed ? ' · 别名判定失败' : ''}`;
    }
    if (output.stage === 'planning') return '剧情规划中';
    return total > 0 ? `${drafts.length + errors} / ${total} 段` : '准备中';
  }
  if (row.status === 'succeeded') {
    return row.kind === 'video_gen' ? '视频已生成' : '定妆图已生成';
  }
  return row.progress > 0 ? `${row.progress}%` : '排队中';
}

export function listTasks(limit = 60): TaskBoard {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT j.id, j.kind, j.status, j.progress, j.episode_id, j.project_id, j.target_type, j.target_id,
              j.input_json, j.output_json, j.error_message,
              j.created_at, j.started_at, j.finished_at,
              e.seq AS episode_seq, e.title AS episode_title,
              s.seq AS segment_seq, s.duration_target AS segment_duration,
              a.name AS asset_name, cc.id AS creation_canvas_id
         FROM jobs j
    LEFT JOIN episodes e ON e.id = j.episode_id
    LEFT JOIN segments s ON j.kind = 'video_gen' AND s.id = j.target_id
    LEFT JOIN asset_versions v ON j.kind = 'image_gen' AND v.id = j.target_id
    LEFT JOIN assets a ON a.id = v.asset_id
    LEFT JOIN creation_canvas_runs cr ON cr.job_id = j.id
    LEFT JOIN creation_canvases cc ON cc.id = cr.canvas_id
        WHERE j.kind IN ('shot_split', 'video_gen', 'image_gen')
        ORDER BY CASE WHEN j.status IN ('running', 'queued') THEN 0 ELSE 1 END,
                 j.created_at DESC
        LIMIT ?`,
    )
    .all(limit) as JobRow[];

  const tasks: TaskView[] = rows.map((row) => {
    const input = parse(row.input_json);
    const output = parse(row.output_json);
    const active = row.status === 'running' || row.status === 'queued';
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      progress: row.progress,
      title: titleOf(row, input),
      detail: detailOf(row, output),
      episodeId: row.episode_id,
      episodeSeq: row.episode_seq,
      episodeTitle: row.episode_title,
      segmentId: row.kind === 'video_gen' && row.segment_seq !== null ? row.target_id : null,
      durationTarget:
        row.kind === 'video_gen'
          ? row.segment_duration
          : row.kind === 'shot_split'
            ? Number(input.durationTarget ?? 0) || null
            : null,
      assetVersionId: row.kind === 'image_gen' ? row.target_id : null,
      creationProjectId: row.target_type === 'creation_canvas_node' ? row.project_id : null,
      creationCanvasId: row.creation_canvas_id,
      creationNodeId: row.target_type === 'creation_canvas_node' ? row.target_id : null,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      canCancel: active && (row.kind === 'shot_split' || row.kind === 'video_gen' || row.target_type === 'creation_canvas_node'),
      canOpen:
        // 拆镜运行中也要能打开：关窗转后台后，实时过程只能从这里进
        (row.kind === 'shot_split' &&
          (row.status === 'succeeded' || row.status === 'running' || row.status === 'queued')) ||
        (row.kind === 'video_gen' && row.status === 'succeeded' && row.segment_seq !== null) ||
        (row.target_type === 'creation_canvas_node' && row.creation_canvas_id !== null),
      applied: row.kind === 'shot_split' && output.applied === true,
      canRecover: row.status === 'failed' && row.kind === 'video_gen'
        && row.segment_seq !== null && typeof output.providerTaskId === 'string'
        && (input.backend ?? 'api') !== 'comfy',
    };
  });

  return { tasks, running: tasks.filter((task) => task.status === 'running' || task.status === 'queued').length };
}

export function cancelTask(jobId: string): void {
  const row = getDatabase()
    .prepare(`SELECT id, kind, status, target_id, target_type FROM jobs WHERE id = ?`)
    .get(jobId) as
    | { id: string; kind: TaskKind; status: TaskStatus; target_id: string | null; target_type: string }
    | undefined;
  if (!row) throw new Error('这个任务不存在');
  if (row.status !== 'running' && row.status !== 'queued') return;

  if (row.target_type === 'creation_canvas_node') {
    cancellerOf('creation_canvas')(jobId);
    return;
  }

  if (row.kind === 'shot_split') {
    cancellerOf('shot_split')(jobId);
    return;
  }
  if (row.kind === 'video_gen') {
    if (row.target_id) cancellerOf('segment_video')(row.target_id);
    // 应用重启后主进程里没有 controller：直接收尾，避免任务页永远显示「生成中」
    getDatabase()
      .prepare(
        `UPDATE jobs SET status = 'cancelled', finished_at = ?, error_message = '已取消'
          WHERE id = ? AND status IN ('running', 'queued')`,
      )
      .run(Date.now(), jobId);
    return;
  }
  throw new Error('这种任务不支持取消');
}
