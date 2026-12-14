import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { CanvasBoard, CanvasOutputView, CanvasProgress, CanvasReferencePreview, CanvasSegmentView, CanvasWorkflowSnapshot } from '../../../platform/contract';
import { PERFORMANCE_LABEL } from '../../storyboard/contract';
import { messageOf } from '../../../renderer/src/lib/errors';
import { useCapsuleMorph } from '../../../renderer/src/components/useCapsuleMorph';

const GEN_PHASE_LABEL: Record<CanvasProgress['phase'], string> = {
  submit: '排队提交',
  render: '生成中',
  download: '下载成片',
};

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

const REFERENCE_ROLE_LABEL: Record<string, string> = { subject: '角色', scene: '场景', prop: '道具' };
const OUTPUT_ASSET_TYPE_LABEL: Record<string, string> = { character: '角色', scene: '场景', prop: '道具' };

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

function applyReferenceSelection(preview: CanvasReferencePreview, selectedImageIds: string[]): CanvasReferencePreview {
  const requested = new Set(selectedImageIds);
  const groups = preview.groups.map((group) => {
    const selectedImageId = group.images.find((image) => requested.has(image.id) && image.available)?.id ?? null;
    return {
      ...group,
      selectedImageId,
      images: group.images.map((image) => ({ ...image, selected: image.id === selectedImageId })),
    };
  });
  return {
    ...preview,
    groups,
    selectedImageIds: groups.flatMap((group) => (group.selectedImageId ? [group.selectedImageId] : [])),
  };
}

export function CanvasView({
  episodeId,
  focusSegmentId = null,
  focusDuration = null,
  onBack,
  onOpenSettings,
  onOpenAssets,
  onChanged,
}: {
  episodeId: string;
  /** 从任务页过来时直接选中这一段 */
  focusSegmentId?: string | null;
  /** 那一段所在的段长档 */
  focusDuration?: number | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenAssets: () => void;
  onChanged: () => void;
}): JSX.Element {
  const [board, setBoard] = useState<CanvasBoard | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  /** 当前打开的是这一档的哪一套分镜（一档可以存多套） */
  const [setId, setSetId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState('');
  const [prompt, setPrompt] = useState<string | null>(null);
  const [referencePreview, setReferencePreview] = useState<CanvasReferencePreview | null>(null);
  const [referencesLoading, setReferencesLoading] = useState(false);
  /** 正在为哪张参考图写形象描述 */
  const [briefBusy, setBriefBusy] = useState<string | null>(null);
  /** 描述变了就重排提示词预览（选中图没变也要刷） */
  const [briefTick, setBriefTick] = useState(0);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  /** 正在设为暂不绑定 / 恢复提醒的资产版本 */
  const [skipBusy, setSkipBusy] = useState<string | null>(null);
  const referenceSelectionsRef = useRef<Record<string, string[]>>({});
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [progress, setProgress] = useState<CanvasProgress | null>(null);
  /** 生成胶囊：从段头按钮展开，承接阶段/已用时/取消；结束后收拢 */
  const actionsRef = useRef<HTMLDivElement>(null);
  const genButtonRef = useRef<HTMLButtonElement>(null);
  const genCapsuleRef = useRef<HTMLDivElement>(null);
  const genCapsule = useCapsuleMorph({
    openRef: actionsRef,
    triggerRef: genButtonRef,
    panelRef: genCapsuleRef,
  });
  /** 打开着哪条片子的工作流快照 */
  const [snapshot, setSnapshot] = useState<CanvasWorkflowSnapshot | null>(null);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [referenceOutput, setReferenceOutput] = useState<CanvasOutputView | null>(null);
  const [queue, setQueue] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [batchPreview, setBatchPreview] = useState<CanvasReferencePreview[] | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);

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
      setReferencePreview(null);
      setReferenceError(null);
      return;
    }
    let cancelled = false;
    setReferencesLoading(true);
    setReferenceError(null);
    window.starmix
      .previewSegmentReferences(activeId)
      .then((next) => {
        if (!cancelled) {
          const saved = referenceSelectionsRef.current[activeId];
          setReferencePreview(saved ? applyReferenceSelection(next, saved) : next);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setReferencePreview(null);
          setReferenceError(messageOf(cause));
        }
      })
      .finally(() => {
        if (!cancelled) setReferencesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, board?.runningSegmentId]);

  useEffect(() => {
    if (!activeId) {
      setPrompt(null);
      return;
    }
    let cancelled = false;
    const selectedImageIds = referencePreview?.segmentId === activeId ? referencePreview.selectedImageIds : undefined;
    window.starmix
      .previewSegmentPrompt(activeId, selectedImageIds)
      .then((text) => {
        if (!cancelled) setPrompt(text);
      })
      .catch(() => {
        if (!cancelled) setPrompt(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, board?.runningSegmentId, referencePreview?.segmentId, referencePreview?.selectedImageIds.join('|'), briefTick]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const active = useMemo(
    () => board?.segments.find((item) => item.id === activeId) ?? null,
    [board, activeId],
  );

  /** 顶部只列真的存过分镜的档位，空档不占位置 */
  const visibleDurations = useMemo(
    () => (board?.durationSets ?? []).filter((item) => item.segmentCount > 0),
    [board],
  );

  const runningId = progress?.segmentId ?? board?.runningSegmentId ?? null;
  const running = Boolean(runningId);
  const generatingThis = runningId !== null && runningId === activeId;

  // 生成开始/结束与胶囊开合一一对应；收拢不打断任务，任务本身在后台继续
  useEffect(() => {
    if (generatingThis) {
      if (!genCapsule.open) genCapsule.openPanel();
    } else if (genCapsule.open && genCapsule.phase !== 'out') {
      genCapsule.closePanel();
    }
  }, [generatingThis, genCapsule.open, genCapsule.phase]);

  const counts = useMemo(() => {
    if (!board) return { segments: 0, done: 0, stale: 0, minutes: 0 };
    const playable = board.segments.filter((item) => item.selected && !item.selected.missing);
    const done = playable.length;
    const stale = playable.filter((item) => item.selected?.stale).length;
    const seconds = playable.reduce((sum, item) => sum + item.durationTarget, 0);
    return { segments: board.segments.length, done, stale, minutes: seconds / 60 };
  }, [board]);

  const runOne = async (segmentId: string, selectedImageIds?: string[]): Promise<'done' | 'cancelled' | 'failed'> => {
    setError(null);
    setProgress({ segmentId, phase: 'submit', percent: 0, elapsedMs: 0, note: null });
    let outcome: 'done' | 'cancelled' | 'failed' = 'failed';
    try {
      const next = await window.starmix.generateSegmentVideo(segmentId, selectedImageIds);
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
    if (!active || active.blocked || running || !referencePreview || referencePreview.segmentId !== active.id) return;
    setConfirmGenerate(true);
  };

  const confirmAndGenerate = async (): Promise<void> => {
    if (!active || !referencePreview || referencePreview.segmentId !== active.id) return;
    try {
      const saved = await window.starmix.saveSegmentReferenceSelection(active.id, referencePreview.selectedImageIds);
      setReferencePreview(saved);
      setConfirmGenerate(false);
      await runOne(active.id, saved.selectedImageIds);
    } catch (cause) {
      fail(cause);
    }
  };

  /** 让模型看一眼这张参考图，写一句外形描述；写好的描述随图一起进视频提示词 */
  const writeReferenceBrief = async (imageId: string): Promise<void> => {
    if (briefBusy) return;
    setBriefBusy(imageId);
    setError(null);
    try {
      const text = await window.starmix.generateAssetBrief(imageId);
      setReferencePreview((current) =>
        current
          ? {
              ...current,
              groups: current.groups.map((group) => ({
                ...group,
                images: group.images.map((image) => (image.id === imageId ? { ...image, brief: text } : image)),
              })),
            }
          : current,
      );
      setBriefTick((value) => value + 1);
      setToast(`已写好形象描述：${text}`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBriefBusy(null);
    }
  };

  const chooseReferenceImage = (assetVersionId: string, imageId: string | null): void => {
    setReferencePreview((current) => {
      if (!current || current.segmentId !== activeId) return current;
      const groups = current.groups.map((group) => {
        if (group.assetVersionId !== assetVersionId) return group;
        return {
          ...group,
          selectedImageId: imageId,
          images: group.images.map((image) => ({ ...image, selected: image.id === imageId })),
        };
      });
      const selectedImageIds = groups.flatMap((group) => (group.selectedImageId ? [group.selectedImageId] : []));
      referenceSelectionsRef.current[activeId] = selectedImageIds;
      return {
        ...current,
        groups,
        selectedImageIds,
        selectionConfirmed: false,
      };
    });
  };

  /** 已绑定但没生成图的资产：暂不提醒，或恢复提醒 */
  const setReferenceSkip = async (assetVersionId: string, skipped: boolean): Promise<void> => {
    if (skipBusy !== null || !referencePreview || referencePreview.segmentId !== activeId) return;
    setSkipBusy(assetVersionId);
    setError(null);
    try {
      const next = await window.starmix.setSegmentReferenceSkip(activeId, assetVersionId, skipped);
      // 跳过的是零图版本，不动已选图；但要保留本地还没保存的确认状态
      const merged = applyReferenceSelection(next, referencePreview.selectedImageIds);
      setReferencePreview({ ...merged, selectionConfirmed: referencePreview.selectionConfirmed });
      setToast(skipped ? '已暂不绑定，本次不再提醒' : '已恢复提醒');
    } catch (cause) {
      fail(cause);
    } finally {
      setSkipBusy(null);
    }
  };

  const resetReferenceImages = (): void => {
    setReferencePreview((current) => {
      if (!current || current.segmentId !== activeId) return current;
      const defaults = new Set(current.defaultImageIds);
      const groups = current.groups.map((group) => ({
        ...group,
        selectedImageId: group.images.find((image) => defaults.has(image.id))?.id ?? null,
        images: group.images.map((image) => ({ ...image, selected: defaults.has(image.id) })),
      }));
      referenceSelectionsRef.current[activeId] = [...current.defaultImageIds];
      return { ...current, groups, selectedImageIds: [...current.defaultImageIds], selectionConfirmed: false };
    });
  };

  const generateAll = async (): Promise<void> => {
    if (!board || running || batchLoading) return;
    const targets = board.segments.filter((item) => !item.blocked);
    if (targets.length === 0) return;

    if (!batchPreview) {
      setBatchLoading(true);
      setError(null);
      try {
        const previews = await Promise.all(
          targets.map(async (target) => {
            const preview = await window.starmix.previewSegmentReferences(target.id);
            const saved = referenceSelectionsRef.current[target.id];
            return saved ? applyReferenceSelection(preview, saved) : preview;
          }),
        );
        setBatchPreview(previews);
      } catch (cause) {
        setError(messageOf(cause));
      } finally {
        setBatchLoading(false);
      }
      return;
    }

    setBatchPreview(null);
    setQueue({ done: 0, total: targets.length });
    let cancelled = false;
    for (let index = 0; index < targets.length; index += 1) {
      setQueue({ done: index, total: targets.length });
      // 取消就停在这一段，不要接着烧下一段
      const selected = referenceSelectionsRef.current[targets[index].id]
        ?? batchPreview.find((preview) => preview.segmentId === targets[index].id)?.selectedImageIds;
      if ((await runOne(targets[index].id, selected)) === 'cancelled') {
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
  const selectedIndex = active?.selected ? takes.findIndex((item) => item.id === active.selected!.id) : -1;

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
              disabled={busy || batchLoading || !board || board.segments.length === 0 || !board.service}
              onClick={() => void generateAll()}
            >
              {batchLoading
                ? '正在读取参考图…'
                : batchPreview
                  ? `确认生成 ${batchPreview.length} 段`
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

      {board && (visibleDurations.length > 0 || board.segmentSets.length > 1) && (
        <div className="view__tabs">
          {visibleDurations.length > 0 && (
            <div className="segdur">
              {visibleDurations.map((set) => {
                const active = board.durationTarget === set.durationTarget;
                return (
                  <button
                    key={set.durationTarget}
                    type="button"
                    className={`segdur__item${active ? ' segdur__item--active' : ''}`}
                    disabled={running}
                    title={`${set.durationTarget} 秒版：${set.segmentCount} 段 · ${set.videoCount} 条视频`}
                    onClick={() => switchDuration(set.durationTarget)}
                  >
                    {set.durationTarget} 秒 · {set.segmentCount} 段
                  </button>
                );
              })}
            </div>
          )}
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
          <div className="empty__title">
            {visibleDurations.length > 0 ? `${board.durationTarget} 秒这一档还没有分镜` : '这一集还没有分镜'}
          </div>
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
                  <div className="canvas__actions" ref={actionsRef}>
                    <button
                      ref={genButtonRef}
                      type="button"
                      className={`btn btn--small btn--primary${generatingThis ? ' canvas__genbtn--hold' : ''}`}
                      disabled={busy || running || Boolean(active.blocked) || referencesLoading || !referencePreview || Boolean(referenceError)}
                      title={active.blocked ?? referenceError ?? undefined}
                      onClick={generate}
                    >
                      {active.outputs.length > 0 ? '重新生成' : '生成这一段'}
                    </button>
                    {generatingThis && genCapsule.open && (
                      <div
                        ref={genCapsuleRef}
                        className={`canvas__gencap canvas__gencap--${genCapsule.phase}`}
                        style={genCapsule.geometry ? {
                          left: genCapsule.geometry.left,
                          top: genCapsule.geometry.top,
                          right: 'auto',
                          bottom: 'auto',
                          width: genCapsule.geometry.width,
                          height: genCapsule.geometry.height,
                          borderRadius: genCapsule.geometry.radius,
                        } : undefined}
                      >
                        <div className="canvas__gencap__morph">
                          <div className="canvas__gencap__head">
                            <strong>{GEN_PHASE_LABEL[progress?.phase ?? 'submit']}</strong>
                            <span className="canvas__gencap__pct">{Math.round(progress?.percent ?? 0)}%</span>
                          </div>
                          <div className="canvas__gencap__bar">
                            <span style={{ width: `${Math.max(2, Math.min(100, progress?.percent ?? 0))}%` }} />
                          </div>
                          <div className="canvas__gencap__meta">
                            <span>已用时 {Math.max(0, Math.round((progress?.elapsedMs ?? 0) / 1000))} 秒</span>
                            {progress?.note && <span className="canvas__gencap__note">{progress.note}</span>}
                          </div>
                          <button type="button" className="btn btn--small btn--ghost" onClick={cancel}>
                            取消生成
                          </button>
                        </div>
                      </div>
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

                <section className="canvas__references" aria-label="生成前确认参考图">
                  <div className="canvas__references-head">
                    <div>
                      <strong>生成前确认参考图</strong>
                      <span className="canvas__meta">
                        {referencesLoading
                          ? '读取中…'
                          : referencePreview
                             ? (referencePreview.selectionConfirmed ? '已确认 · ' : '') + referencePreview.selectedImageIds.length + ' 张 · ' + referencePreview.groups.length + ' 个资产版本'
                            : '尚未读取'}
                      </span>
                    </div>
                    {referencePreview && referencePreview.defaultImageIds.join('|') !== referencePreview.selectedImageIds.join('|') && (
                      <button type="button" className="btn btn--small btn--ghost" onClick={resetReferenceImages}>
                        恢复默认
                      </button>
                    )}
                  </div>
                  {referencePreview && referencePreview.missingVersions.length > 0 && (
                    <div className="canvas__asset-gaps" role="status">
                      <div className="canvas__asset-gaps-head">
                        <strong>有 {referencePreview.missingVersions.length} 个已绑定资产还没有生成图</strong>
                        <span className="canvas__meta">这些资产这次不会带入；补齐后才会成为参考图。</span>
                      </div>
                      <ul className="canvas__asset-gaps-list">
                        {referencePreview.missingVersions.map((version) => (
                          <li key={version.assetVersionId}>
                            <span>
                              {version.assetName} · {version.versionLabel}
                              <span className="canvas__meta"> · {REFERENCE_ROLE_LABEL[version.role] ?? version.role}</span>
                            </span>
                            <span className="canvas__asset-gaps-actions">
                              <button type="button" className="btn btn--small btn--ghost" onClick={onOpenAssets}>
                                去图里补建
                              </button>
                              <button
                                type="button"
                                className="btn btn--small btn--ghost"
                                disabled={skipBusy !== null}
                                onClick={() => void setReferenceSkip(version.assetVersionId, true)}
                              >
                                {skipBusy === version.assetVersionId ? '处理中…' : '暂不绑定'}
                              </button>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {referencePreview && referencePreview.skippedVersions.length > 0 && (
                    <div className="canvas__asset-skipped">
                      <span className="canvas__meta">已暂不绑定：</span>
                      {referencePreview.skippedVersions.map((version) => (
                        <span key={version.assetVersionId} className="canvas__asset-skipped-item">
                          {version.assetName} · {version.versionLabel}
                          <button
                            type="button"
                            className="btn btn--small btn--ghost"
                            disabled={skipBusy !== null}
                            onClick={() => void setReferenceSkip(version.assetVersionId, false)}
                          >
                            {skipBusy === version.assetVersionId ? '处理中…' : '恢复提醒'}
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {referenceError ? (
                    <div className="canvas__references-empty canvas__references-empty--error">{referenceError}</div>
                  ) : referencesLoading ? (
                    <div className="canvas__references-empty">正在读取本段所需资产…</div>
                  ) : !referencePreview || referencePreview.groups.length === 0 ? (
                    <div className="canvas__references-empty">
                      {referencePreview && (referencePreview.missingVersions.length > 0 || referencePreview.skippedVersions.length > 0)
                        ? '本段绑定的资产都还没有可用的图，将只按文字提示生成。'
                        : '本段没有绑定可用的资产参考图，将按文字提示生成。'}
                    </div>
                  ) : (
                    <div className="canvas__reference-groups">
                      {referencePreview.groups.map((group) => {
                        const target = group.images.find((image) => image.id === group.selectedImageId) ?? null;
                        return (
                        <div key={group.assetVersionId} className="canvas__reference-group">
                          <div className="canvas__reference-group-head">
                            <div>
                              <strong>{group.assetName}</strong>
                              <span className="canvas__meta">
                                {REFERENCE_ROLE_LABEL[group.role] ?? group.role} · {group.versionLabel}
                              </span>
                            </div>
                            <div className="canvas__reference-group-act">
                              {target && (
                                <button
                                  type="button"
                                  className="btn btn--small btn--ghost"
                                  disabled={briefBusy !== null}
                                  title={target.brief ? '这张图已有形象描述，重新看图生成' : '让模型看一眼这张图，写一句外形描述'}
                                  onClick={() => void writeReferenceBrief(target.id)}
                                >
                                  {briefBusy === target.id ? '看图生成中…' : target.brief ? '✦ 重写描述' : '✦ 写描述'}
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn--small btn--ghost"
                                aria-pressed={group.selectedImageId === null}
                                onClick={() => chooseReferenceImage(group.assetVersionId, null)}
                              >
                                不带入
                              </button>
                            </div>
                          </div>
                          <div className="canvas__reference-grid">
                            {group.images.map((image) => (
                              <button
                                key={image.id}
                                type="button"
                                className={'canvas__reference-card' + (image.selected ? ' canvas__reference-card--selected' : '') + (!image.available ? ' canvas__reference-card--missing' : '')}
                                aria-pressed={image.selected}
                                disabled={!image.available}
                                title={image.available ? (image.isPrimary ? '主图，点击切换为本次参考图' : '备选图，点击使用') : '文件缺失'}
                                onClick={() => chooseReferenceImage(group.assetVersionId, image.id)}
                              >
                                {image.url ? <img src={image.url} alt={group.assetName + '参考图'} /> : <span>文件缺失</span>}
                                <span className="canvas__reference-card-meta">
                                  {image.isPrimary ? '主图' : '备选'}{image.selected ? ' · 已选' : ''}{image.stale ? (image.staleReason === 'description_changed' ? ' · 文字已变' : ' · 风格待核对') : ''}
                                </span>
                              </button>
                            ))}
                          </div>
                          {target?.brief && <p className="canvas__reference-brief">{target.brief}</p>}
                          {group.selectedImageId === null && (
                            <span className="canvas__references-warning">这个资产版本不会带入本次生成</span>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  )}
                  {referencePreview?.groups.some(group => group.images.some(image => image.selected && image.stale)) && (
                    <div className="canvas__references-warning">所选参考图的文字或全局风格需要复核。请在资产页查看大图，确认风格或重新生成后再使用。</div>
                  )}
                  {referencePreview && referencePreview.selectedImageIds.length < referencePreview.groups.length && (
                    <div className="canvas__references-warning">
                      有 {referencePreview.groups.length - referencePreview.selectedImageIds.length} 个资产版本未带入；请确认这是有意选择。
                    </div>
                  )}
                </section>

                {queue && (
                  <div className="canvas__queue">
                    批量生成 {queue.done + (running ? 1 : 0)} / {queue.total}
                  </div>
                )}

                {/* 播放器：16:9 定尺 + 吸附在右栏顶部，滚到片子和提示词时也不消失 */}
                <div className="canvas__player">
                <div className={`canvas__stage${active.selected && !active.selected.missing ? ' glow' : ''}`}>
                  {active.selected && !active.selected.missing && (
                    <>
                      <div className="glow__halo" aria-hidden="true" />
                      <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                      <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
                    </>
                  )}
                  <div className="canvas__surface">
                  {active.selected && !active.selected.missing ? (
                    // 本地片子只有几 MB，一次读完最稳；metadata 会贴着缓冲边缘边下边播，
                    // 机器一忙就容易在关键帧边界停住（2026-11-06 用户报「卡在第 3 秒」）。
                    <video
                      key={active.selected.id}
                      className="canvas__video"
                      src={active.selected.url}
                      controls
                      preload="auto"
                      playsInline
                    />
                  ) : generatingThis ? (
                    // 阶段与耗时都在生成胶囊里，舞台只留占位
                    <div className="canvas__empty canvas__empty--hold" aria-label="视频生成中" />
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
                          disabled={busy || running || referencesLoading || !referencePreview || Boolean(referenceError)}
                          onClick={generate}
                        >
                          生成这一段
                        </button>
                      )}
                    </div>
                  )}
                  </div>
                </div>

                  {takes.length > 0 && (
                    <div className="canvas__playerbar">
                      <button
                        type="button"
                        className="btn btn--small btn--ghost"
                        disabled={busy || running || selectedIndex <= 0}
                        title="上一版"
                        onClick={() => void selectOutput(takes[selectedIndex - 1])}
                      >
                        ‹
                      </button>
                      <span className="canvas__playerbar-version">
                        {selectedIndex >= 0 ? `第 ${selectedIndex + 1} 版 / 共 ${takes.length} 版` : `共 ${takes.length} 版`}
                      </span>
                      <button
                        type="button"
                        className="btn btn--small btn--ghost"
                        disabled={busy || running || selectedIndex < 0 || selectedIndex >= takes.length - 1}
                        title="下一版"
                        onClick={() => void selectOutput(takes[selectedIndex + 1])}
                      >
                        ›
                      </button>
                      {active.selected && (
                        <span className="canvas__meta">
                          {timeText(active.selected.createdAt)} · {bytesText(active.selected.sizeBytes)}
                          {active.selected.references.length > 0 ? ` · 参考图 ${active.selected.references.length} 张` : ''}
                        </span>
                      )}
                      {active.selected?.stale && <span className="state state--warn">{active.stale ? '分镜已旧' : '已过期'}</span>}
                      {active.selected?.missing && <span className="state state--warn">文件缺失</span>}
                      <span className="canvas__playerbar-actions">
                        {active.selected && !active.selected.isSelected && (
                          <button
                            type="button"
                            className="btn btn--small btn--ghost"
                            disabled={busy || running || active.selected.missing}
                            onClick={() => void selectOutput(active.selected!)}
                          >
                            设为主片
                          </button>
                        )}
                        {active.selected?.isSelected && <span className="state state--ok">主片</span>}
                        {active.selected?.workflow?.hasSnapshot && (
                          <button type="button" className="btn btn--small btn--ghost" onClick={() => void openWorkflow(active.selected!)}>
                            工作流
                          </button>
                        )}
                      </span>
                    </div>
                  )}
                </div>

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
                        {output.references.length > 0 && <span className="canvas__meta">参考图 {output.references.length} 张</span>}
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
                          {output.references.length > 0 && (
                            <button
                              type="button"
                              className="btn btn--small btn--ghost"
                              onClick={() => setReferenceOutput(output)}
                            >
                              参考图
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

      {batchPreview && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="确认批量生成视频">
          <div className="dialog dialog--wide dialog--confirm-video">
            <header className="dialog__head">
              <div>
                <div className="view__eyebrow">批量生成前检查</div>
                <h2 className="dialog__title">确认 {batchPreview.length} 段的参考图</h2>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setBatchPreview(null)}>
                返回编辑
              </button>
            </header>
            <div className="dialog__body">
              <p className="canvas__references-note">每段都会按下面的数量提交。需要更换或取消图片时，点击对应段落的“编辑本段”，调整完成后重新打开批量检查。</p>
              <div className="canvas__batch-list">
                {batchPreview.map((preview) => {
                  const segment = board?.segments.find((item) => item.id === preview.segmentId);
                  const selectedImages = preview.groups.flatMap((group) => group.images.filter((image) => image.selected).map((image) => ({ image, assetName: group.assetName })));
                  return (
                    <div key={preview.segmentId} className="canvas__batch-row">
                      <div className="canvas__batch-row-head">
                        <div>
                          <strong>第 {segment?.seq ?? '—'} 段 · {segment?.title ?? '—'}</strong>
                          <span className="canvas__meta">已选 {preview.selectedImageIds.length} 张 / {preview.groups.length} 个资产版本</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn--small btn--ghost"
                          onClick={() => {
                            setBatchPreview(null);
                            setActiveId(preview.segmentId);
                          }}
                        >
                          编辑本段
                        </button>
                      </div>
                      <div className="canvas__batch-thumbs">
                        {selectedImages.length > 0 ? selectedImages.map(({ image, assetName }) => (
                          <div key={image.id} className="canvas__batch-thumb" title={assetName}>
                            {image.url ? <img src={image.url} alt={assetName + '参考图'} /> : <span>文件缺失</span>}
                            <span>{assetName}</span>
                          </div>
                        )) : <span className="canvas__meta">本段不带入资产参考图</span>}
                      </div>
                      {preview.selectedImageIds.length < preview.groups.length && (
                        <span className="canvas__references-warning">有 {preview.groups.length - preview.selectedImageIds.length} 个资产版本未带入</span>
                      )}
                      {preview.missingVersions.length > 0 && (
                        <span className="canvas__references-warning">
                          有 {preview.missingVersions.length} 个已绑定资产还没生成图
                        </span>
                      )}
                      {preview.skippedVersions.length > 0 && (
                        <span className="canvas__meta">已暂不绑定 {preview.skippedVersions.length} 个</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <footer className="dialog__foot">
              <button type="button" className="btn btn--ghost" onClick={() => setBatchPreview(null)}>
                继续调整
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void generateAll()}>
                确认并生成全部
              </button>
            </footer>
          </div>
        </div>
      )}

      {confirmGenerate && active && referencePreview && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="确认生成视频">
          <div className="dialog dialog--wide dialog--confirm-video">
            <header className="dialog__head">
              <div>
                <div className="view__eyebrow">生成前最后确认</div>
                <h2 className="dialog__title">生成第 {active.seq} 段：{active.title}</h2>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmGenerate(false)}>
                返回编辑
              </button>
            </header>
            <div className="dialog__body">
              <div className="canvas__confirm-summary">
                <strong>将带入 {referencePreview.selectedImageIds.length} 张资产参考图</strong>
                <span>角色、场景和道具按下面已确认的图片保持一致。</span>
              </div>
              <div className="canvas__confirm-images">
                {referencePreview.groups.flatMap((group) => group.images.filter((image) => image.selected).map((image) => (
                  <div key={image.id} className="canvas__confirm-image">
                    {image.url ? <img src={image.url} alt={group.assetName + '参考图'} /> : <span>文件缺失</span>}
                    <span>{group.assetName}</span>
                  </div>
                )))}
                {referencePreview.selectedImageIds.length === 0 && <span className="canvas__meta">本次不带入资产参考图。</span>}
              </div>
              {referencePreview.selectedImageIds.length < referencePreview.groups.length && (
                <div className="dialog__note--warn">
                  有 {referencePreview.groups.length - referencePreview.selectedImageIds.length} 个资产版本未带入。确认后才会开始调用视频服务。
                </div>
              )}
              {referencePreview.missingVersions.length > 0 && (
                <div className="dialog__note--warn">
                  还有 {referencePreview.missingVersions.length} 个已绑定资产没有生成图
                  （{referencePreview.missingVersions.map((version) => version.assetName).join('、')}）。
                  本次会先按文字提示生成；建议回「图」里补齐，或把它设为暂不绑定。
                </div>
              )}
              <details className="splitpeek" open>
                <summary>实际发送的提示词</summary>
                <pre className="canvas__prompt">{prompt ?? '读取中…'}</pre>
              </details>
            </div>
            <footer className="dialog__foot">
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmGenerate(false)}>
                继续调整
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void confirmAndGenerate()}>
                确认并生成
              </button>
            </footer>
          </div>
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

      {referenceOutput && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="本条成片使用的参考图">
          <div className="dialog dialog--wide">
            <header className="dialog__head">
              <div>
                <div className="view__eyebrow">这条片子实际带入的资产</div>
                <h2 className="dialog__title">参考图 · {timeText(referenceOutput.createdAt)}</h2>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setReferenceOutput(null)}>
                关闭
              </button>
            </header>
            <div className="dialog__body">
              <p className="dialog__note">以下记录来自生成确认时保存的候选图选择，不会随资产主图变化而改写。</p>
              <div className="canvas__output-references">
                {referenceOutput.references.map((reference) => (
                  <figure key={reference.id} className="canvas__output-reference">
                    <div className="canvas__output-reference-art">
                      {reference.url ? <img src={reference.url} alt={`${reference.assetName}参考图`} /> : <span>文件缺失</span>}
                    </div>
                    <figcaption>
                      <strong>{reference.assetName}</strong>
                      <span>{OUTPUT_ASSET_TYPE_LABEL[reference.assetType] ?? reference.assetType} · {reference.versionLabel}</span>
                      <span>{REFERENCE_ROLE_LABEL[reference.role] ?? reference.role}{reference.stale ? ' · 文字已变' : ''}</span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
