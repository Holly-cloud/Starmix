import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { CanvasBoard, CanvasOutputView, CanvasProgress, CanvasSegmentView, CanvasWorkflowSnapshot } from '../../../shared/contract';
import { PERFORMANCE_LABEL } from '../../../shared/modes.mjs';
import { messageOf } from '../lib/errors';

function bytesText(size: number | null): string {
  if (!size) return '—';
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function timeText(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function chipOf(segment: CanvasSegmentView, running: boolean): { text: string; tone: string } {
  if (running) return { text: '生成中', tone: 'run' };
  if (!segment.valid) return { text: '有问题', tone: 'warn' };
  if (segment.selected) {
    if (segment.selected.missing) return { text: '文件缺失', tone: 'warn' };
    if (!segment.selected.stale) return { text: '已生成', tone: 'ok' };
    // 分镜本身已旧：片子没坏，是它依据的分镜还是旧的
    return segment.stale ? { text: '分镜已旧', tone: 'warn' } : { text: '已过期', tone: 'warn' };
  }
  if (segment.outputs.length > 0) return { text: '未选主片', tone: 'muted' };
  return { text: '未生成', tone: 'muted' };
}

const PHASE_TEXT: Record<CanvasProgress['phase'], string> = {
  submit: '提交任务',
  render: '模型生成中',
  download: '下载文件',
};

export function CanvasView({
  episodeId,
  focusSegmentId = null,
  focusDuration = null,
  onBack,
  onOpenSettings,
  onChanged,
}: {
  episodeId: string;
  /** 从任务页过来时直接选中这一段 */
  focusSegmentId?: string | null;
  /** 那一段所在的段长档 */
  focusDuration?: number | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onChanged: () => void;
}): JSX.Element {
  const [board, setBoard] = useState<CanvasBoard | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  /** 当前打开的是这一档的哪一套分镜（一档可以存多套） */
  const [setId, setSetId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState('');
  const [prompt, setPrompt] = useState<string | null>(null);
  const [progress, setProgress] = useState<CanvasProgress | null>(null);
  /** 打开着哪条片子的工作流快照 */
  const [snapshot, setSnapshot] = useState<CanvasWorkflowSnapshot | null>(null);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [queue, setQueue] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const apply = useCallback(
    (next: CanvasBoard) => {
      setBoard(next);
      setDuration(next.durationTarget);
      setSetId(next.activeSetId);
      setActiveId((prev) => (next.segments.some((item) => item.id === prev) ? prev : (next.segments[0]?.id ?? '')));
    },
    [],
  );

  const load = useCallback(
    async (prefer?: string, wanted: number | null = duration, wantedSet: string | null = setId) => {
      const next = await window.starmix.getCanvasBoard(episodeId, wanted, wantedSet);
      setBoard(next);
      setDuration(next.durationTarget);
      setSetId(next.activeSetId);
      setActiveId((prev) => {
        const wantedId = prefer ?? prev;
        return next.segments.some((item) => item.id === wantedId) ? wantedId : (next.segments[0]?.id ?? '');
      });
    },
    [episodeId, duration, setId],
  );

  useEffect(() => {
    let cancelled = false;
    setBoard(null);
    window.starmix
      .getCanvasBoard(episodeId, focusDuration)
      .then((next) => {
        if (cancelled) return;
        setBoard(next);
        setDuration(next.durationTarget);
        setSetId(next.activeSetId);
        setActiveId(
          focusSegmentId && next.segments.some((item) => item.id === focusSegmentId)
            ? focusSegmentId
            : (next.segments[0]?.id ?? ''),
        );
      })
      .catch((cause: unknown) => {
        if (!cancelled) fail(cause);
      });
    return () => {
      cancelled = true;
    };
  }, [episodeId, fail, focusSegmentId, focusDuration]);

  const switchDuration = (next: number): void => {
    if (next === duration) return;
    // 换档时交给主进程挑这一档默认打开的那套，不要沿用上一档的 setId
    void load('', next, null).catch(fail);
  };

  /**
   * 切到同一档的另一套分镜。
   * 顺手把它记成默认打开的那套：下次进来还是它，不用再点一次。
   */
  const switchSet = (next: string): void => {
    if (!next || next === setId) return;
    void window.starmix
      .activateSegmentSet(next)
      .then(() => load('', duration, next))
      .catch(fail);
  };

  // 进度回调里要用最新的 load，但又不想因为 load 变化重挂监听
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    const off = window.starmix.onCanvasProgress((next) => {
      setProgress(next);
      // 100% 说明后台已经把文件写完、记录也进库了。
      // 这时主动拉一次看板，不等那次 invoke 返回——长连接抖一下它可能
      // 一直悬着，界面就会卡在「生成中 100%」，可实际上视频早就在库里了。
      if (next.percent < 100) return;
      void loadRef
        .current(next.segmentId)
        .then(() => {
          setProgress((current) =>
            current && current.segmentId === next.segmentId && current.percent >= 100 ? null : current,
          );
        })
        .catch(() => undefined);
    });
    return off;
  }, []);

  useEffect(() => {
    if (!activeId) {
      setPrompt(null);
      return;
    }
    let cancelled = false;
    window.starmix
      .previewSegmentPrompt(activeId)
      .then((text) => {
        if (!cancelled) setPrompt(text);
      })
      .catch(() => {
        if (!cancelled) setPrompt(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, board?.runningSegmentId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const active = useMemo(
    () => board?.segments.find((item) => item.id === activeId) ?? null,
    [board, activeId],
  );

  const runningId = progress?.segmentId ?? board?.runningSegmentId ?? null;
  const running = Boolean(runningId);
  const generatingThis = runningId !== null && runningId === activeId;

  const counts = useMemo(() => {
    if (!board) return { segments: 0, done: 0, stale: 0, minutes: 0 };
    const playable = board.segments.filter((item) => item.selected && !item.selected.missing);
    const done = playable.length;
    const stale = playable.filter((item) => item.selected?.stale).length;
    const seconds = playable.reduce((sum, item) => sum + item.durationTarget, 0);
    return { segments: board.segments.length, done, stale, minutes: seconds / 60 };
  }, [board]);

  const runOne = async (segmentId: string): Promise<'done' | 'cancelled' | 'failed'> => {
    setError(null);
    setProgress({ segmentId, phase: 'submit', percent: 0, elapsedMs: 0, note: null });
    let outcome: 'done' | 'cancelled' | 'failed' = 'failed';
    try {
      const next = await window.starmix.generateSegmentVideo(segmentId);
      apply(next);
      setToast('视频已生成');
      onChanged();
      outcome = 'done';
    } catch (cause) {
      const message = messageOf(cause);
      if (message.startsWith('已取消')) {
        setToast('已取消生成，没有写入任何文件');
        outcome = 'cancelled';
      } else {
        setError(message);
      }
    } finally {
      setProgress(null);
      await load(segmentId).catch(() => undefined);
    }
    return outcome;
  };

  const generate = (): void => {
    if (!active || active.blocked || running) return;
    void runOne(active.id);
  };

  const generateAll = async (): Promise<void> => {
    if (!board || running) return;
    if (!confirmAll) {
      setConfirmAll(true);
      window.setTimeout(() => setConfirmAll(false), 5000);
      return;
    }
    setConfirmAll(false);
    const targets = board.segments.filter((item) => !item.blocked);
    if (targets.length === 0) return;
    setQueue({ done: 0, total: targets.length });
    let cancelled = false;
    for (let index = 0; index < targets.length; index += 1) {
      setQueue({ done: index, total: targets.length });
      // 取消就停在这一段，不要接着烧下一段
      if ((await runOne(targets[index].id)) === 'cancelled') {
        cancelled = true;
        break;
      }
    }
    setQueue(null);
    if (!cancelled) setToast('批量生成结束');
  };

  const cancel = (): void => {
    if (!runningId) return;
    void window.starmix.cancelSegmentVideo(runningId);
  };

  /** 看这条片子当时是用哪份工作流、哪些参数生成的 */
  const openWorkflow = async (output: CanvasOutputView): Promise<void> => {
    setSnapshotOpen(true);
    setSnapshot(null);
    try {
      setSnapshot(await window.starmix.readOutputWorkflow(output.id));
    } catch (cause) {
      fail(cause);
      setSnapshotOpen(false);
    }
  };

  const selectOutput = async (output: CanvasOutputView): Promise<void> => {    setBusy(true);
    setError(null);
    try {
      apply(await window.starmix.selectCanvasOutput(output.id));
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const removeOutput = async (output: CanvasOutputView): Promise<void> => {
    if (confirmDelete !== output.id) {
      setConfirmDelete(output.id);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      apply(await window.starmix.deleteCanvasOutput(output.id));
      setConfirmDelete(null);
      setToast('已删除这条视频');
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const takes = active ? [...active.outputs].sort((a, b) => a.createdAt - b.createdAt) : [];
  const takeIndex = (id: string): number => takes.findIndex((item) => item.id === id) + 1;

  return (
    <div className="view view--fill">
      <header className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">画 · 成片</div>
          <h2>
            第 {board?.episodeSeq ?? '—'} 集 · {board?.episodeTitle ?? '—'}
          </h2>
        </div>
        <div className="view__actions">
          <span className="shotcount">
            {board
              ? `${counts.segments} 段 · 有片 ${counts.done} 段${counts.done > 0 ? ` · ${counts.minutes.toFixed(1)} 分钟` : ''}${counts.stale > 0 ? ` · 需重做 ${counts.stale} 段` : ''}`
              : '—'}
          </span>
          {running ? (
            <button type="button" className="btn btn--danger" onClick={cancel}>
              取消生成
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || !board || board.segments.length === 0 || !board.service}
              onClick={() => void generateAll()}
            >
              {confirmAll
                ? `确认生成 ${board?.segments.filter((item) => !item.blocked).length ?? 0} 段`
                : '生成全部'}
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={busy || running}>
            刷新
          </button>
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            ← 返回
          </button>
        </div>
      </header>

      {board && (
        <div className="view__tabs">
          <div className="segdur">
            {[15, 20, 30].map((value) => {
              const set = board.durationSets.find((item) => item.durationTarget === value);
              const active = board.durationTarget === value;
              return (
                <button
                  key={value}
                  type="button"
                  className={`segdur__item${active ? ' segdur__item--active' : ''}`}
                  disabled={running}
                  title={`${value} 秒版：${set?.segmentCount ?? 0} 段 · ${set?.videoCount ?? 0} 条视频`}
                  onClick={() => switchDuration(value)}
                >
                  {value} 秒 · {set?.segmentCount ?? 0} 段
                </button>
              );
            })}
          </div>
          {board.segmentSets.length > 1 && (
            <div className="setbar" role="tablist" aria-label="分镜套">
              {board.segmentSets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === board.activeSetId}
                  className={`setchip${item.id === board.activeSetId ? ' setchip--active' : ''}`}
                  disabled={running}
                  title={`${item.label}：${item.segmentCount} 段 · ${item.videoCount} 条视频`}
                  onClick={() => switchSet(item.id)}
                >
                  <span className="setchip__name">{item.label}</span>
                  <span className="setchip__meta">{item.segmentCount} 段</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
          {!board?.service && (
            <button type="button" className="btn btn--small" onClick={onOpenSettings}>
              去配置
            </button>
          )}
        </div>
      )}

      {!board ? (
        <div className="placeholder">读取成片…</div>
      ) : board.segments.length === 0 ? (
        <div className="empty">
          <div className="empty__title">{board.durationTarget} 秒这一档还没有分镜</div>
          <p className="empty__text">先把剧本拆成分镜，才能按段生成视频。</p>
          <button type="button" className="btn btn--primary" onClick={onBack}>
            去分镜页
          </button>
        </div>
      ) : (
        <div className="shots">
          <aside className="seglist">
            {board.segments.map((segment) => {
              const chip = chipOf(segment, segment.id === runningId);
              return (
                <button
                  key={segment.id}
                  type="button"
                  className={`segitem${segment.id === activeId ? ' segitem--active' : ''}`}
                  onClick={() => {
                    setConfirmDelete(null);
                    setActiveId(segment.id);
                  }}
                >
                  <span className="segitem__head">
                    <span className="segitem__seq">{String(segment.seq).padStart(2, '0')}</span>
                    <span className="segitem__title">{segment.title}</span>
                    <span className={`state state--${chip.tone}`}>{chip.text}</span>
                  </span>
                  <span className="segitem__meta">
                    <span>{segment.durationTarget} 秒</span>
                    <span>{segment.shotCount} 镜</span>
                    {segment.outputs.length > 0 && <span>{segment.outputs.length} 版</span>}
                    {segment.stale && !segment.selected && <span className="segitem__bad">分镜已改</span>}
                  </span>
                </button>
              );
            })}
          </aside>

          <section className="shots__editor canvas__panel">
            {!active ? (
              <div className="placeholder">选择左边的一段</div>
            ) : (
              <>
                <div className="canvas__head">
                  <span className="canvas__name">
                    {String(active.seq).padStart(2, '0')} · {active.title}
                  </span>
                  <span className="canvas__meta">
                    {active.durationTarget} 秒 · {active.shotCount} 镜 · {board.aspectRatio}
                    {active.performanceMode !== 'normal' ? ` · ${PERFORMANCE_LABEL[active.performanceMode]}` : ''}
                  </span>
                  <div className="canvas__actions">
                    {generatingThis ? (
                      <span className="canvas__meta">生成中…</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--small btn--primary"
                        disabled={busy || running || Boolean(active.blocked)}
                        title={active.blocked ?? undefined}
                        onClick={generate}
                      >
                        {active.outputs.length > 0 ? '重新生成' : '生成这一段'}
                      </button>
                    )}
                  </div>
                </div>

                {active.blocked && !generatingThis && (
                  <div className="alert alert--inline">
                    <span>{active.blocked}</span>
                    {!board.service && (
                      <button type="button" className="btn btn--small" onClick={onOpenSettings}>
                        去配置
                      </button>
                    )}
                  </div>
                )}

                {queue && (
                  <div className="canvas__queue">
                    批量生成 {queue.done + (running ? 1 : 0)} / {queue.total}
                  </div>
                )}

                <div className="canvas__stage">
                  {active.selected && !active.selected.missing ? (
                    <video
                      key={active.selected.id}
                      className="canvas__video"
                      src={active.selected.url}
                      controls
                      preload="metadata"
                    />
                  ) : generatingThis ? (
                    <div className="canvas__empty">
                      <div>生成中…</div>
                      <span>{progress ? `${progress.percent}%` : ''}</span>
                    </div>
                  ) : active.selected?.missing ? (
                    <div className="canvas__empty">
                      <div>文件缺失</div>
                      <span>{active.selected.filePath ?? '—'}</span>
                    </div>
                  ) : (
                    <div className="canvas__empty">
                      <div>这一段还没有视频</div>
                      {!active.blocked && (
                        <button
                          type="button"
                          className="btn btn--primary"
                          disabled={busy || running}
                          onClick={generate}
                        >
                          生成这一段
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {generatingThis && progress && (
                  <div className="splitprog canvas__prog">
                    <div className="splitprog__bar">
                      <span style={{ width: `${progress.percent}%` }} />
                    </div>
                    <div className="splitprog__meta">
                      <span>{PHASE_TEXT[progress.phase]}</span>
                      <span>
                        {progress.percent}% · {Math.round(progress.elapsedMs / 1000)} 秒
                      </span>
                    </div>
                  </div>
                )}

                <div className="canvas__takes">
                  <div className="canvas__takes-head">
                    <span>这一段的片子</span>
                    <span className="canvas__meta">{takes.length} 条</span>
                  </div>
                  {takes.length === 0 ? (
                    <div className="canvas__take canvas__take--empty">还没有生成过</div>
                  ) : (
                    takes.map((output) => (
                      <div
                        key={output.id}
                        className={`canvas__take${output.isSelected ? ' canvas__take--active' : ''}`}
                      >
                        <span className="canvas__take-name">第 {takeIndex(output.id)} 版</span>
                        <span className="canvas__meta">{timeText(output.createdAt)}</span>
                        <span className="canvas__meta">{bytesText(output.sizeBytes)}</span>
                        {output.stale && (
                          <span className="state state--warn">{active.stale ? '分镜已旧' : '已过期'}</span>
                        )}
                        {output.missing && <span className="state state--warn">文件缺失</span>}
                        <span className="canvas__take-actions">
                          {output.isSelected ? (
                            <span className="state state--ok">主片</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn--small btn--ghost"
                              disabled={busy || running || output.missing}
                              onClick={() => void selectOutput(output)}
                            >
                              设为主片
                            </button>
                          )}
                          {output.workflow?.hasSnapshot && (
                            <button
                              type="button"
                              className="btn btn--small btn--ghost"
                              onClick={() => void openWorkflow(output)}
                            >
                              工作流
                            </button>
                          )}
                          <button
                            type="button"
                            className={`btn btn--small${confirmDelete === output.id ? ' btn--danger' : ' btn--ghost'}`}
                            disabled={busy || running}
                            onClick={() => void removeOutput(output)}
                          >
                            {confirmDelete === output.id ? '确认删除' : '删除'}
                          </button>
                          {confirmDelete === output.id && (
                            <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(null)}>
                              取消
                            </button>
                          )}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <details className="splitpeek">
                  <summary>发给模型的提示词</summary>
                  <pre className="canvas__prompt">{prompt ?? '读取中…'}</pre>
                </details>
              </>
            )}
          </section>
        </div>
      )}

      {snapshotOpen && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="生成这条片子的工作流">
          <div className="dialog dialog--wide">
            <header className="dialog__head">
              <div>
                <div className="view__eyebrow">这条片子是怎么来的</div>
                <h2 className="dialog__title">{snapshot?.workflowName ?? '读取中…'}</h2>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setSnapshotOpen(false)}>
                关闭
              </button>
            </header>
            <div className="dialog__body">
              {!snapshot ? (
                <p className="wfdetail__loading">读取中…</p>
              ) : (
                <>
                  <dl className="wfsnap">
                    <div className="wfsnap__row">
                      <dt>工作流</dt>
                      <dd>{snapshot.workflowId}</dd>
                    </div>
                    <div className="wfsnap__row">
                      <dt>生成的</dt>
                      <dd>{new Date(snapshot.generatedAt).toLocaleString()}</dd>
                    </div>
                    {snapshot.setLabel && (
                      <div className="wfsnap__row">
                        <dt>分镜</dt>
                        <dd>{snapshot.setLabel}</dd>
                      </div>
                    )}
                    <div className="wfsnap__row">
                      <dt>服务</dt>
                      <dd>{snapshot.provider}</dd>
                    </div>
                    <div className="wfsnap__row">
                      <dt>时长</dt>
                      <dd>{snapshot.durationSeconds} 秒</dd>
                    </div>
                    <div className="wfsnap__row">
                      <dt>画幅</dt>
                      <dd>{snapshot.aspectRatio}</dd>
                    </div>
                    <div className="wfsnap__row">
                      <dt>参考图</dt>
                      <dd>{snapshot.referenceImages.length} 张</dd>
                    </div>
                  </dl>

                  {snapshot.referenceImages.length > 0 && (
                    <ul className="wfsnap__files">
                      {snapshot.referenceImages.map((file, index) => (
                        <li key={`${file}-${index}`}>{file}</li>
                      ))}
                    </ul>
                  )}

                  {Object.keys(snapshot.overrides).length > 0 && (
                    <details className="splitpeek" open>
                      <summary>改过的参数（{Object.keys(snapshot.overrides).length} 项）</summary>
                      <table className="wfparams">
                        <thead>
                          <tr>
                            <th>参数</th>
                            <th>节点</th>
                            <th>值</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.entries(snapshot.overrides).map(([key, value]) => {
                            const cut = key.lastIndexOf('.');
                            return (
                              <tr key={key}>
                                <td className="wfparams__field">{key.slice(cut + 1)}</td>
                                <td className="wfparams__node">{key.slice(0, cut)}</td>
                                <td className="wfparams__value">{String(value)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </details>
                  )}

                  <details className="splitpeek">
                    <summary>完整工作流</summary>
                    <pre className="canvas__prompt wfsnap__code">
                      {JSON.stringify(snapshot.workflow, null, 2)}
                    </pre>
                  </details>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
