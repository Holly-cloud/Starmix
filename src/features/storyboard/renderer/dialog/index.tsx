import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  ConfigView,
  SplitApplyResult,
  SplitBlock,
  SplitEngineId,
  SplitExtensionOption,
  SplitExtensionSelection,
  SplitJobDetail,
  SplitLlmSelection,
  SplitPreparation,
  SplitSegmentDraft,
  SplitSnapshotView,
} from '../../../../platform/contract';
import type { DialogueMode, PerformanceMode } from '../../main/plan/modes.mjs';
import { getSplitEngine } from '../../main/plan/engines.mjs';
import { isDraftWritable } from '../../main/generate/split.mjs';
import { capsOf, comfyCapsOf } from '../../../../platform/video/caps.mjs';
import { messageOf } from '../../../../renderer/src/lib/errors';
import { useCapsuleMorph } from '../../../../renderer/src/components/useCapsuleMorph';
import { SplitRunPanel } from '../SplitRunPanel';
import { DialogFooter } from './DialogFooter';
import type { SplitErrorInfo } from './ErrorNotice';
import { ErrorNotice } from './ErrorNotice';
import { PlanPanel } from './PlanPanel';
import type { Row } from './ReviewList';
import { ReviewList } from './ReviewList';
import { ReviewNotices } from './ReviewNotices';
import { MorphRunCapsule, StaticRunCapsule } from './RunCapsule';

type Phase = 'plan' | 'run' | 'review';

function message(cause: unknown): string {
  return messageOf(cause);
}

function splitErrorInfo(value: string): SplitErrorInfo {
  if (/HTTP\s*504|网关超时|gateway timeout/i.test(value)) {
    return {
      kind: 'gateway-timeout',
      title: '模型服务响应超时',
      code: 'HTTP 504 · 网关超时',
      summary: '上游服务没有在网关规定时间内返回。',
    };
  }
  return {
    kind: 'generic',
    title: '操作失败',
    code: null,
    summary: value,
  };
}

export function SplitDialog({
  episodeId,
  engine: engineProp = 'classic',
  defaultDuration,
  resumeJobId = null,
  onClose,
  onApplied,
  onBackground,
  onOpenSettings,
  onOpenScript,
}: {
  episodeId: string;
  engine?: SplitEngineId;
  defaultDuration: number;
  /** 从任务页打开：直接看这次后台拆镜的结果，不再重新生成 */
  resumeJobId?: string | null;
  onClose: () => void;
  onApplied: (result: SplitApplyResult) => void;
  /** 已转后台：调用方关掉对话框并提示去「任务」看 */
  onBackground?: (jobId: string) => void;
  onOpenSettings: () => void;
  /** 还没有剧本稿时，跳到「文」页转换 */
  onOpenScript?: () => void;
}): JSX.Element {
  const [phase, setPhase] = useState<Phase>(resumeJobId ? 'review' : 'plan');
  const [engine, setEngine] = useState<SplitEngineId>(engineProp);
  const [target, setTarget] = useState(() => {
    const allowed = getSplitEngine(engineProp).targets;
    return allowed.includes(defaultDuration) ? defaultDuration : 30;
  });
  const [aspect, setAspect] = useState('16:9');
  const [aspectSaving, setAspectSaving] = useState(false);
  const [extensions, setExtensions] = useState<SplitExtensionSelection>({ genre: null, modules: [] });
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [extensionQuery, setExtensionQuery] = useState('');
  const [inheritPrevious, setInheritPrevious] = useState(true);
  const [count, setCount] = useState<number | null>(null);
  /** 写入方式：另存一套（默认，旧的不动）还是覆盖当前那套 */
  const [writeMode, setWriteMode] = useState<'new' | 'replace'>('new');
  const [performance, setPerformance] = useState<PerformanceMode>('normal');
  const [dialogue, setDialogue] = useState<DialogueMode>('locked');
  const [combat, setCombat] = useState(false);
  const [extraPrompt, setExtraPrompt] = useState('');
  const [preparation, setPreparation] = useState<SplitPreparation | null>(null);
  const [jobDetail, setJobDetail] = useState<SplitJobDetail | null>(null);
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [providerId, setProviderId] = useState('');
  const [modelName, setModelName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [snapshot, setSnapshot] = useState<SplitSnapshotView | null>(null);
  /** run 阶段要展示的那次任务；面板自己轮询运行态，这里只给身份与分段 */
  const [running, setRunning] = useState<{
    jobId: string;
    blocks: SplitBlock[];
    snapshotId: string;
    episodeSeq: number;
    planningSeconds: number | null;
  } | null>(null);
  /** 本次运行是否由本对话框的「开始拆分」按钮形变而来（从任务页重开时为 false） */
  const [runMorph, setRunMorph] = useState(false);
  /** 运行面板是否仍在跑；只有跑的时候才点亮光晕 */
  const [runActive, setRunActive] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const pendingDismiss = useRef<(() => void) | null>(null);
  /** 运行态胶囊：从「开始拆分」按钮展开到对话框正文区域，关闭不取消任务 */
  const capsule = useCapsuleMorph({
    openRef: dialogRef,
    triggerRef: startRef,
    panelRef: capsuleRef,
    targetContainerRef: bodyRef,
  });
  const dismissRun = useCallback(
    (action: () => void): void => {
      if (!runMorph) {
        action();
        return;
      }
      pendingDismiss.current = action;
      capsule.closePanel();
    },
    [runMorph, capsule],
  );
  useEffect(() => {
    if (capsule.open || !pendingDismiss.current) return;
    const action = pendingDismiss.current;
    pendingDismiss.current = null;
    action();
  }, [capsule.open]);
  useEffect(() => {
    if (phase === 'run') return;
    setRunActive(false);
    setRunMorph(false);
  }, [phase]);
  const errorInfo = error ? splitErrorInfo(error) : null;
  useEffect(() => {
    if (resumeJobId) return;
    setSnapshot(null);
  }, [episodeId, engine, extensions.genre, extensions.modules.join(','), target, count, performance, dialogue, combat, extraPrompt, inheritPrevious, providerId, modelName, resumeJobId]);

  const model = useMemo<{ ready: boolean; label: string; name: string; selection: SplitLlmSelection | null }>(() => {
    const unavailable = { ready: false, name: '', selection: null };
    if (!config) return { ...unavailable, label: '读取配置…' };
    const binding = config.bindings.find((item) => item.task === 'shot-split');
    const effectiveId = providerId || binding?.providerId || config.defaultProviderId;
    const provider = config.providers.find((item) => item.id === effectiveId);
    if (!provider) return { ...unavailable, label: '还没有可用模型' };
    const name = modelName ?? (providerId ? provider.model : binding?.model ?? provider.model);
    const selection = { providerId: provider.id, model: name.trim() };
    if (provider.kind !== 'llm') return { ready: false, label: `「${provider.name}」不是 LLM 服务`, name, selection };
    if (!provider.hasKey) return { ready: false, label: `「${provider.name}」缺 API Key`, name, selection };
    if (!selection.model) return { ready: false, label: '请输入模型名称', name, selection };
    return { ready: true, label: `${provider.name} · ${selection.model}`, name, selection };
  }, [config, providerId, modelName]);
  const videoCapability = useMemo(() => {
    if (!config) return null;
    const provider = config.providers.find((item) => item.id === config.videoProviderId)
      ?? config.providers.find((item) => item.kind === 'video');
    if (!provider || provider.kind !== 'video') return null;
    const caps = provider.params.videoBackend === 'comfy'
      ? comfyCapsOf(provider.params.videoMaxSeconds)
      : capsOf(provider.model, provider.params.videoMaxSeconds);
    return { providerName: provider.name, maxSeconds: caps.maxSeconds };
  }, [config]);
  useEffect(() => {
    if (resumeJobId || snapshot || !videoCapability || target <= videoCapability.maxSeconds) return;
    const supported = getSplitEngine(engine).targets.filter((value) => value <= videoCapability.maxSeconds).at(-1);
    if (supported) setTarget(supported);
  }, [resumeJobId, snapshot, target, videoCapability, engine]);
  const primaryActionLabel = busy
    ? '启动中…'
    : loading || !preparation
      ? '读取分集信息…'
      : !model.ready
        ? config ? '请先配置模型' : '读取模型配置…'
        : '分析剧情并生成镜头';



  useEffect(() => {
    let cancelled = false;
    window.starmix
      .getConfig()
      .then((next) => {
        if (!cancelled) setConfig(next);
      })
      .catch(() => {
        if (!cancelled) setConfig(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (resumeJobId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const fetchTarget = getSplitEngine(engine).targets.includes(target) ? target : 30;
    window.starmix
      .getSplitPreparation(episodeId, fetchTarget, engine)
      .then((next) => {
        if (cancelled) return;
        setPreparation(next);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(message(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [episodeId, target, engine, resumeJobId, refreshKey]);

  // 顶栏切换后同步；恢复旧任务时以任务里冻结的引擎为准。
  useEffect(() => {
    if (!resumeJobId) setEngine(engineProp);
  }, [engineProp, resumeJobId]);

  // 画幅从本集读；用户改过后不再被旧准备结果覆盖
  useEffect(() => {
    if (preparation) setAspect(preparation.aspectRatio);
  }, [preparation]);

  // 换引擎时把不在白名单里的段长落到 30，并关掉新引擎没有的武戏。
  useEffect(() => {
    const allowed = getSplitEngine(engine).targets;
    if (!allowed.includes(target)) setTarget(30);
    if (engine !== 'classic') setCombat(false);
    if (engine !== 'novel') setExtensions({ genre: null, modules: [] });
  }, [engine, target]);

  /** 把一次任务的草稿与失败段接管进确认页；运行面板收尾和任务页打开都走这里 */
  const adoptJob = useCallback((job: SplitJobDetail) => {
    setJobDetail(job);
    setSnapshot(job.snapshot);
    setRows(
      job.blocks.map((block) => {
        const draft = job.drafts.find((item) => item.seq === block.index) ?? null;
        const failure = job.errors.find((item) => item.seq === block.index) ?? null;
        return {
          key: `job${block.index}`,
          block,
          status: draft ? 'done' : failure ? 'error' : 'pending',
          draft,
          error: failure?.message ?? null,
        };
      }),
    );
    setPhase('review');
  }, []);

  // 任务页打开结果：草稿与失败段都在 job.output_json 里，不再重新调模型
  useEffect(() => {
    if (!resumeJobId) return;
    let cancelled = false;
    setLoading(true);
    window.starmix
      .getSplitJob(resumeJobId)
      .then((job) => {
        if (cancelled) return;
        setEngine(job.engine);
        setExtensions(job.extensions ?? { genre: null, modules: [] });
        setTarget(job.durationTarget);
        setPerformance(job.performanceMode);
        setDialogue(job.dialogueMode);
        setCombat(job.combat);
        setInheritPrevious(job.snapshot?.priorContext?.enabled !== false);
        setExtraPrompt(job.extraPrompt ?? '');
        adoptJob(job);
        // 任务还在跑就直接进运行面板，而不是给一份不会自己刷新的结果页
        if (job.status === 'running' || job.status === 'queued') {
          setRunning({ jobId: job.id, blocks: job.blocks, snapshotId: job.snapshot?.id ?? '', episodeSeq: job.episodeSeq, planningSeconds: null });
          setPhase('run');
        }
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(message(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resumeJobId, refreshKey, adoptJob]);

  // 写入目标取当前套数；镜头和来源仍取任务冻结的规划，不重新切分任务。
  useEffect(() => {
    if (!jobDetail) return;
    let cancelled = false;
    window.starmix.getSplitPreparation(episodeId, jobDetail.durationTarget, jobDetail.engine)
      .then((current) => { if (!cancelled) setPreparation(current); })
      .catch(() => { if (!cancelled) setPreparation(null); });
    return () => { cancelled = true; };
  }, [episodeId, jobDetail?.id, jobDetail?.durationTarget, jobDetail?.engine]);

  const patch = useCallback((index: number, next: Partial<Row>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...next } : row)));
  }, []);

  const changeAspect = async (value: string): Promise<void> => {
    if (value === aspect) return;
    setAspectSaving(true);
    setError(null);
    try {
      await window.starmix.setEpisodeAspect(episodeId, value);
      setAspect(value);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setAspectSaving(false);
    }
  };

  const analyze = async (): Promise<void> => {
    if (!preparation || !model.ready || !model.selection || aspectSaving) return;
    setBusy(true);
    setError(null);
    try {
      const { jobId } = await window.starmix.startSplitJob({
        analyze: true,
        llm: model.selection, inheritPrevious,
        episodeId,
        durationTarget: target,
        count,
        engine,
        extensions: engine === 'novel' ? extensions : { genre: null, modules: [] },
        performanceMode: performance,
        dialogueMode: dialogue,
        combat,
        extraPrompt: extraPrompt.trim() || null,
      });
      // 配置页保留，按钮就地展开成运行胶囊；关掉不会中断任务（规范 §3.1）。
      setRunning({ jobId, blocks: [], snapshotId: '', episodeSeq: preparation.episodeSeq, planningSeconds: null });
      setRunMorph(true);
      setPhase('run');
      capsule.openPanel();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (index: number): Promise<void> => {
    const jobId = jobDetail?.id ?? resumeJobId;
    if (!jobId || !snapshot || jobDetail?.sourceIssue) return;
    patch(index, { status: 'running', error: null });
    setBusy(true);
    setError(null);
    try {
      const job = await window.starmix.retrySplitJob(jobId, rows[index].block.index);
      setJobDetail(job);
      setSnapshot(job.snapshot);
      setRows(job.blocks.map((block) => {
        const draft = job.drafts.find((item) => item.seq === block.index) ?? null;
        const failure = job.errors.find((item) => item.seq === block.index);
        return { key: `job${block.index}`, block, draft, status: draft ? 'done' : failure ? 'error' : 'pending', error: failure?.message ?? null };
      }));
    } catch (cause) {
      patch(index, { status: 'error', error: message(cause) });
    } finally { setBusy(false); }
  };

  const writable = rows.filter((row) => row.status === 'done' && row.draft && isDraftWritable(row.draft));
  const skipped = rows.length - writable.length;
  const fullCoverage = rows.length > 0 && skipped === 0;
  // 后台已经自动落库的任务：确认页只用来复核，不再提供第二次写入
  const appliedResult = jobDetail?.applied ? jobDetail.applyResult : null;
  const appliedShots = writable.reduce((sum, row) => sum + (row.draft?.shots.length ?? 0), 0);
  const appliedCheck = appliedResult?.check ?? null;
  const aliasedNames = appliedCheck?.matched.map((item) => item.name) ?? [];
  const canApply = writable.length > 0 && Boolean(snapshot) && !jobDetail?.sourceIssue && !appliedResult;

  const apply = async (): Promise<void> => {
    if (!canApply || !snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const useReplace = fullCoverage && writeMode === 'replace' && Boolean(preparation?.activeSetId);
      const result = await window.starmix.applySplit({
        snapshotId: snapshot.id,
        episodeId,
        durationTarget: jobDetail?.durationTarget ?? preparation?.durationTarget ?? target,
        mode: useReplace ? 'replace' : 'new',
        setId: useReplace ? (preparation?.activeSetId ?? null) : null,
        label: fullCoverage ? null : `草稿（${writable.length}/${rows.length} 段）`,
        allowPartial: !fullCoverage,
        items: writable.map((row) => {
          const draft = row.draft as SplitSegmentDraft;
          return {
            snapshotId: draft.snapshotId,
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
            // H3 版技能给的两条音轨；其他技能这里是 null，落库为空
            soundscape: draft.soundscape,
            music: draft.music,
            shots: draft.shots,
          };
        }),
      });
      if (jobDetail) {
        // 只是记一笔「这份结果已经写入」，失败不影响写入本身
        void window.starmix.markSplitJobApplied(jobDetail.id).catch(() => undefined);
      }
      onApplied(result);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };

  const retryError = (): void => {
    if (busy) return;
    setError(null);
    if (phase === 'plan') {
      if (preparation) void analyze();
      else setRefreshKey((value) => value + 1);
      return;
    }
    if (phase === 'review' && canApply) {
      void apply();
      return;
    }
    setRefreshKey((value) => value + 1);
  };

  const retryLabel = phase === 'plan'
    ? preparation ? '重新分析剧情' : '重新读取分集信息'
    : canApply ? '重新写入' : '重新读取结果';

  const nextSetSeq = (preparation?.existingSets ?? 0) + 1;
  const replaceMode = fullCoverage && writeMode === 'replace' && Boolean(preparation?.activeSetId);
  const writeHint = !preparation
    ? '—'
    : !fullCoverage
      ? `当前仅 ${writable.length}/${rows.length} 段可保存，将另存为草稿套，不覆盖已有分镜`
    : replaceMode
      ? `会删掉${preparation.activeSetLabel ?? '当前这套'}的 ${preparation.existingSegments} 段${
          preparation.existingVideos > 0 ? `与 ${preparation.existingVideos} 条视频` : ''
        }；其他套与段长都不动`
      : preparation.existingSegments > 0
        ? `第 ${preparation.existingSets} 套的 ${preparation.existingSegments} 段原样留着，随时能切回去`
        : '这一档还没有分镜，直接存成第一套';

  const runPanelNode = running ? (
    <SplitRunPanel
      jobId={running.jobId}
      blocks={running.blocks}
      snapshotId={running.snapshotId || null}
      episodeSeq={running.episodeSeq}
      planningSeconds={running.planningSeconds}
      onActiveChange={setRunActive}
      onCancel={() => {
        void window.starmix.cancelTask(running.jobId).catch((cause: unknown) => setError(message(cause)));
      }}
      onReview={() => {
        // 复核回到遮罩弹窗：先把胶囊收拢回按钮，再切内容（任务不受影响）
        dismissRun(() => {
          void window.starmix
            .getSplitJob(running.jobId)
            .then(adoptJob)
            .catch((cause: unknown) => setError(message(cause)));
        });
      }}
    />
  ) : null;

  const engineDef = getSplitEngine(engine);
  const allowedTargets = engineDef.targets;
  const extensionOptions = preparation?.extensions ?? [];
  const extensionCount = (extensions.genre ? 1 : 0) + extensions.modules.length;
  const canCombat = engine === 'classic' && (preparation?.provides ?? []).includes('combat');
  const extensionQueryText = extensionQuery.trim().toLowerCase();
  const visibleExtensions = extensionOptions.filter((item) =>
    !extensionQueryText || `${item.label} ${item.hint} ${item.group}`.toLowerCase().includes(extensionQueryText),
  );
  const genreOptions = visibleExtensions.filter((item) => item.kind === 'genre');
  const moduleGroups = new Map<string, SplitExtensionOption[]>();
  for (const item of visibleExtensions.filter((entry) => entry.kind === 'module')) {
    const list = moduleGroups.get(item.group) ?? [];
    list.push(item);
    moduleGroups.set(item.group, list);
  }

  const toggleModule = (id: string): void => {
    const option = extensionOptions.find((item) => item.id === id);
    setExtensions((prev) => {
      const picked = new Set(prev.modules);
      if (picked.has(id)) {
        picked.delete(id);
        if (option?.parentId) picked.delete(option.parentId);
        // 父模块关掉时，依赖它的子模块一起关，避免留下「子项还在、父项没了」的选择
        for (const entry of extensionOptions) {
          if (entry.parentId === id) picked.delete(entry.id);
        }
      } else {
        picked.add(id);
        if (option?.parentId) picked.add(option.parentId);
      }
      return { ...prev, modules: extensionOptions.filter((item) => picked.has(item.id)).map((item) => item.id) };
    });
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="自动拆分">
      <div className="dialog dialog--wide dialog--split" ref={dialogRef}>
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">
              镜 · 自动拆分
              {preparation ? ` · 第 ${preparation.episodeSeq} 集` : jobDetail ? ` · 第 ${jobDetail.episodeSeq} 集` : ''}
            </div>
            <h2 className="dialog__title">
              {phase === 'plan' ? '把剧本切成分镜' : phase === 'run' ? '拆镜运行中' : appliedResult ? '已存入分镜' : '确认后写入'}
            </h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => dismissRun(onClose)} disabled={busy}>
            关闭
          </button>
        </header>

        <div className={`dialog__body${phase === 'run' ? ' dialog__body--run' : ''}`} ref={bodyRef}>
          <ErrorNotice
            errorInfo={errorInfo}
            error={error}
            retryError={retryError}
            retryLabel={retryLabel}
            onOpenSettings={onOpenSettings}
            onOpenScript={onOpenScript}
          />

          {phase === 'run' && running && !runMorph && (
            <StaticRunCapsule runActive={runActive} runPanelNode={runPanelNode} />
        )}

          {phase === 'plan' && (
            <PlanPanel
              engine={engine}
              preparation={preparation}
              loading={loading}
              allowedTargets={allowedTargets}
              target={target}
              setTarget={setTarget}
              busy={busy}
              videoCapability={videoCapability}
              aspect={aspect}
              changeAspect={changeAspect}
              aspectSaving={aspectSaving}
              inheritPrevious={inheritPrevious}
              setInheritPrevious={setInheritPrevious}
              performance={performance}
              setPerformance={setPerformance}
              dialogue={dialogue}
              setDialogue={setDialogue}
              canCombat={canCombat}
              combat={combat}
              setCombat={setCombat}
              extensionOpen={extensionOpen}
              setExtensionOpen={setExtensionOpen}
              extensionCount={extensionCount}
              extensions={extensions}
              setExtensions={setExtensions}
              extensionOptions={extensionOptions}
              extensionQuery={extensionQuery}
              setExtensionQuery={setExtensionQuery}
              genreOptions={genreOptions}
              moduleGroups={moduleGroups}
              toggleModule={toggleModule}
              extraPrompt={extraPrompt}
              setExtraPrompt={setExtraPrompt}
              count={count}
              setCount={setCount}
              snapshot={snapshot}
              config={config}
              providerId={providerId}
              setProviderId={setProviderId}
              setModelName={setModelName}
              setError={setError}
              model={model}
              onOpenSettings={onOpenSettings}
            />
          )}

          <ReviewNotices
            phase={phase}
            appliedResult={appliedResult}
            appliedShots={appliedShots}
            aliasedNames={aliasedNames}
            appliedCheck={appliedCheck}
            jobDetail={jobDetail}
            preparation={preparation}
            setWriteMode={setWriteMode}
            replaceMode={replaceMode}
            fullCoverage={fullCoverage}
            nextSetSeq={nextSetSeq}
            writeHint={writeHint}
            busy={busy}
            snapshot={snapshot}
          />

          {resumeJobId && !jobDetail && loading && (
            <div className="placeholder">读取任务结果…</div>
          )}

          <ReviewList
            phase={phase}
            resumeJobId={resumeJobId}
            jobDetail={jobDetail}
            rows={rows}
            expanded={expanded}
            setExpanded={setExpanded}
            busy={busy}
            snapshot={snapshot}
            retry={retry}
          />
        </div>

        {/* 形变胶囊挂在对话框（定位基准）下：量的是正文区域，展开后仍不覆盖头部与底栏 */}
        {phase === 'run' && running && runMorph && (
          <MorphRunCapsule capsule={capsule} capsuleRef={capsuleRef} runActive={runActive} runPanelNode={runPanelNode} />
        )}

        <DialogFooter
          phase={phase}
          resumeJobId={resumeJobId}
          jobDetail={jobDetail}
          preparation={preparation}
          appliedResult={appliedResult}
          writable={writable}
          skipped={skipped}
          busy={busy}
          canApply={canApply}
          fullCoverage={fullCoverage}
          replaceMode={replaceMode}
          nextSetSeq={nextSetSeq}
          model={model}
          loading={loading}
          aspectSaving={aspectSaving}
          running={running}
          startRef={startRef}
          primaryActionLabel={primaryActionLabel}
          onClose={onClose}
          onApplied={onApplied}
          onBackground={onBackground}
          apply={apply}
          setPhase={setPhase}
          setRows={setRows}
          setExpanded={setExpanded}
          analyze={analyze}
          dismissRun={dismissRun}
        />
      </div>
    </div>
  );
}
