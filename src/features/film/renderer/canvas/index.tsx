import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { CanvasBoard, CanvasOutputView, CanvasProgress, CanvasReferencePreview, CanvasWorkflowSnapshot } from '../../../../platform/contract';
import { messageOf } from '../../../../renderer/src/lib/errors';
import { useCapsuleMorph } from '../../../../renderer/src/components/useCapsuleMorph';
import { BatchConfirmDialog } from './BatchConfirmDialog';
import { CanvasHeader } from './CanvasHeader';
import { GenerateConfirmDialog } from './GenerateConfirmDialog';
import { GenerationPanel } from './GenerationPanel';
import { PreviewPanel } from './PreviewPanel';
import { ReferenceOutputDialog } from './ReferenceOutputDialog';
import { ReferencePanel } from './ReferencePanel';
import { SegmentList } from './SegmentList';
import { WorkflowDialog } from './WorkflowDialog';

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
      <CanvasHeader
        board={board}
        counts={counts}
        running={running}
        busy={busy}
        batchLoading={batchLoading}
        batchPreview={batchPreview}
        visibleDurations={visibleDurations}
        cancel={cancel}
        generateAll={generateAll}
        load={load}
        onBack={onBack}
        switchDuration={switchDuration}
        switchSet={switchSet}
      />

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
        <SegmentList
          board={board}
          activeId={activeId}
          runningId={runningId}
          setActiveId={setActiveId}
          setConfirmDelete={setConfirmDelete}
        />

          <section className="shots__editor canvas__panel">
            {!active ? (
              <div className="placeholder">选择左边的一段</div>
            ) : (
              <>
                <GenerationPanel
                  active={active}
                  board={board}
                  generatingThis={generatingThis}
                  busy={busy}
                  running={running}
                  referencesLoading={referencesLoading}
                  referencePreview={referencePreview}
                  referenceError={referenceError}
                  progress={progress}
                  queue={queue}
                  genCapsule={genCapsule}
                  actionsRef={actionsRef}
                  genButtonRef={genButtonRef}
                  genCapsuleRef={genCapsuleRef}
                  generate={generate}
                  cancel={cancel}
                  onOpenSettings={onOpenSettings}
                />

                <ReferencePanel
                  referencesLoading={referencesLoading}
                  referencePreview={referencePreview}
                  referenceError={referenceError}
                  skipBusy={skipBusy}
                  briefBusy={briefBusy}
                  resetReferenceImages={resetReferenceImages}
                  onOpenAssets={onOpenAssets}
                  setReferenceSkip={setReferenceSkip}
                  writeReferenceBrief={writeReferenceBrief}
                  chooseReferenceImage={chooseReferenceImage}
                />

                <PreviewPanel
                  active={active}
                  generatingThis={generatingThis}
                  busy={busy}
                  running={running}
                  referencesLoading={referencesLoading}
                  referencePreview={referencePreview}
                  referenceError={referenceError}
                  generate={generate}
                  takes={takes}
                  takeIndex={takeIndex}
                  selectedIndex={selectedIndex}
                  confirmDelete={confirmDelete}
                  prompt={prompt}
                  selectOutput={selectOutput}
                  setReferenceOutput={setReferenceOutput}
                  openWorkflow={openWorkflow}
                  removeOutput={removeOutput}
                  setConfirmDelete={setConfirmDelete}
                />
              </>
            )}
          </section>
        </div>
      )}

      {batchPreview && (
        <BatchConfirmDialog
          batchPreview={batchPreview}
          board={board}
          setBatchPreview={setBatchPreview}
          setActiveId={setActiveId}
          generateAll={generateAll}
        />
      )}

      {confirmGenerate && active && referencePreview && (
        <GenerateConfirmDialog
          active={active}
          referencePreview={referencePreview}
          prompt={prompt}
          setConfirmGenerate={setConfirmGenerate}
          confirmAndGenerate={confirmAndGenerate}
        />
      )}

      {snapshotOpen && (
        <WorkflowDialog snapshot={snapshot} setSnapshotOpen={setSnapshotOpen} />
      )}

      {referenceOutput && (
        <ReferenceOutputDialog referenceOutput={referenceOutput} setReferenceOutput={setReferenceOutput} />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
