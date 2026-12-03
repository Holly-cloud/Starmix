// 任务页：后台生成的东西都在这里。
//
// 只读 jobs 表，不自己记状态；running 的时候每 2 秒刷一次，跑完就停。
// 拆镜完成即自动存入分镜库，任务页直接给「去分镜」；只有没存成时才打开确认对话框。

import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { TaskBoard, TaskStatus, TaskView as TaskRow } from '../../../platform/contract';
import { SplitDialog } from '../../../features/split/renderer/SplitDialog';
import { messageOf } from '../lib/errors';

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '进行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const KIND_LABEL: Record<string, string> = {
  shot_split: '拆镜',
  video_gen: '视频',
  image_gen: '定妆图',
};

function timeOf(ms: number): string {
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (sameDay) return `今天 ${clock}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${clock}`;
}

export function TasksView({
  onOpenCanvas,
  onOpenShots,
  onOpenSettings,
  onOpenCreationCanvas,
}: {
  onOpenCanvas: (episodeId: string, segmentId: string, durationTarget: number | null) => void;
  onOpenShots: (episodeId: string, message?: string) => void;
  onOpenSettings: () => void;
  onOpenCreationCanvas: (projectId: string | null) => void;
}): JSX.Element {
  const [board, setBoard] = useState<TaskBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [review, setReview] = useState<TaskRow | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await window.starmix.listTasks();
      setBoard(next);
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 固定每 2 秒刷一次：任务可能从别的页面起（比如拆镜转后台），
  // 只在自己「有运行中任务」时才轮询会漏掉刚起的那一个
  useEffect(() => {
    const timer = window.setInterval(() => {
      void load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refresh = async (): Promise<void> => {
    setBusy(true);
    await load();
    setBusy(false);
  };

  const cancel = async (task: TaskRow): Promise<void> => {
    try {
      await window.starmix.cancelTask(task.id);
      setToast(`已取消：${task.title}`);
      await load();
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const recover = async (task: TaskRow): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.starmix.recoverVideoJob(task.id);
      setToast(`已找回：${task.title}`);
      await load();
    } catch (cause) {
      setError(messageOf(cause));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const open = (task: TaskRow): void => {
    if (task.creationCanvasId) {
      onOpenCreationCanvas(task.creationProjectId);
      return;
    }
    if (task.kind === 'shot_split') {
      if (task.applied && task.episodeId) {
        onOpenShots(task.episodeId);
        return;
      }
      setReview(task);
      return;
    }
    if (task.kind === 'video_gen' && task.episodeId && task.segmentId) {
      onOpenCanvas(task.episodeId, task.segmentId, task.durationTarget);
    }
  };

  return (
    <div className="tasks">
      <header className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">后台</div>
          <h2>任务</h2>
        </div>
        <div className="view__actions">
          {board && board.running > 0 && <span className="shotcount">{board.running} 个进行中</span>}
          <button type="button" className="btn" onClick={() => void refresh()} disabled={busy}>
            {busy ? '刷新中' : '刷新'}
          </button>
        </div>
      </header>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {!board ? (
        <div className="placeholder">读取中…</div>
      ) : board.tasks.length === 0 ? (
        <div className="empty">
          <div className="empty__title">还没有任务</div>
          <p className="empty__text">拆镜、定妆图、视频生成开始后都会出现在这里，关掉页面也会继续跑。</p>
        </div>
      ) : (
        <div className="tasklist">
          {board.tasks.map((task) => {
            const active = task.status === 'running' || task.status === 'queued';
            return (
              <article className={`taskcard taskcard--${task.status}`} key={task.id}>
                <div className="taskcard__kind">{KIND_LABEL[task.kind] ?? '任务'}</div>

                <div className="taskcard__main">
                  <div className="taskcard__title">{task.title}</div>
                  <div className="taskcard__meta">
                    <span className={`taskcard__status taskcard__status--${task.status}`}>
                      {STATUS_LABEL[task.status]}
                    </span>
                    {task.detail && <span>{task.detail}</span>}
                    <span>{timeOf(task.createdAt)}</span>
                  </div>
                  {active && (
                    <div className="taskcard__bar">
                      <span style={{ width: `${Math.max(2, task.progress)}%` }} />
                    </div>
                  )}
                </div>

                <div className="taskcard__actions">
                  {task.canRecover && (
                    <button type="button" className="btn btn--small" disabled={busy} onClick={() => void recover(task)}>
                      找回原任务
                    </button>
                  )}
                  {task.canCancel && (
                    <button type="button" className="btn btn--small btn--ghost" onClick={() => void cancel(task)}>
                      取消
                    </button>
                  )}
                  {task.canOpen && (
                    <button type="button" className="btn btn--small" onClick={() => open(task)}>
                      {task.kind === 'shot_split'
                        ? active
                          ? '实时进度'
                          : task.applied
                            ? '去分镜'
                            : '查看结果'
                        : task.creationCanvasId
                          ? '创作画布'
                          : '去画页'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}

      {review && review.episodeId && (
        <SplitDialog
          episodeId={review.episodeId}
          defaultDuration={review.durationTarget ?? 30}
          resumeJobId={review.id}
          onClose={() => setReview(null)}
          onApplied={(result) => {
            const episodeId = review.episodeId as string;
            setReview(null);
            void load();
            onOpenShots(
              episodeId,
              `已${result.deleted > 0 ? '覆盖' : '存为'}${result.setLabel}：${result.created} 段${
                result.deleted > 0 ? `，删掉旧段 ${result.deleted} 段` : ''
              }${result.check.matched.length > 0 ? `，资产名归并 ${result.check.matched.length} 项` : ''}`,
            );
          }}
          onOpenSettings={onOpenSettings}
        />
      )}
    </div>
  );
}
