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
} from '../../../platform/contract';
import type { DialogueMode, PerformanceMode } from '../main/plan/modes.mjs';
import { getSplitEngine } from '../main/plan/engines.mjs';
import {
  DIALOGUE_LABEL,
  DIALOGUE_MODES,
  PERFORMANCE_CAPTION,
  PERFORMANCE_LABEL,
  PERFORMANCE_MODES,
} from '../main/plan/modes.mjs';
import { expectedShots, isDraftWritable, SHOT_LINE_BUDGET } from '../main/generate/split.mjs';
import { capsOf, comfyCapsOf } from '../../../platform/video/caps.mjs';
import { messageOf } from '../../../renderer/src/lib/errors';
import { useCapsuleMorph } from '../../../renderer/src/components/useCapsuleMorph';
import { SplitFactEditor } from './SplitFactEditor';
import { SplitRunPanel } from './SplitRunPanel';

interface Row {
  key: string;
  block: SplitBlock;
  status: 'pending' | 'running' | 'done' | 'error';
  draft: SplitSegmentDraft | null;
  error: string | null;
}

type Phase = 'plan' | 'run' | 'review';

function message(cause: unknown): string {
  return messageOf(cause);
}

type SplitErrorKind = 'gateway-timeout' | 'generic';

interface SplitErrorInfo {
  kind: SplitErrorKind;
  title: string;
  code: string | null;
  summary: string;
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

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000} 秒` : `${(ms / 1000).toFixed(1)} 秒`;
}

function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} 秒`;
  const min = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${min} 分` : `${min} 分 ${rest} 秒`;
}

const ASPECTS: Array<{ value: string; label: string }> = [
  { value: '16:9', label: '横屏 16:9' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '1:1', label: '方形 1:1' },
];

function pad(value: number): string {
  return String(value).padStart(2, '0');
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
          {errorInfo?.kind === 'gateway-timeout' && (
            <div className="spliterror spliterror--timeout" role="alert" aria-live="polite">
              <span className="spliterror__icon" aria-hidden="true">!</span>
              <div className="spliterror__content">
                <div className="spliterror__title">
                  <strong>{errorInfo.title}</strong>
                  <span className="spliterror__code">{errorInfo.code}</span>
                </div>
                <p>{errorInfo.summary}</p>
                <div className="spliterror__assurance">
                  <span aria-hidden="true">✓</span>
                  <span>原文和已有剧本稿未改动，当前拆镜设置也已保留。</span>
                </div>
                <p className="spliterror__hint">可以稍后重试；如果反复发生，去「设置 → 模型服务」提高超时或更换服务。</p>
                <div className="spliterror__actions">
                  <button type="button" className="btn btn--primary btn--small" onClick={retryError}>
                    {retryLabel}
                  </button>
                  <button type="button" className="btn btn--ghost btn--small" onClick={onOpenSettings}>
                    打开模型服务设置
                  </button>
                </div>
                <details className="spliterror__details">
                  <summary>查看技术详情</summary>
                  <code>{error}</code>
                </details>
              </div>
            </div>
          )}
          {errorInfo?.kind === 'generic' && (
            <div className="alert" role="alert">
              <strong>{errorInfo.title}</strong>
              <span>{errorInfo.summary}</span>
              {/剧本稿/.test(error ?? '') && onOpenScript && (
                <button type="button" className="btn btn--small" onClick={onOpenScript}>
                  去「文」转剧本
                </button>
              )}
            </div>
          )}

          {phase === 'run' && running && !runMorph && (
            <div className={`splitcapsule splitcapsule--static${runActive ? ' glow' : ''}`}>
              {runActive && (
                <>
                  <div className="glow__halo" aria-hidden="true" />
                  <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                  <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
                </>
              )}
              <div className="splitcapsule__scroll">
                <div className="splitcapsule__morph">{runPanelNode}</div>
              </div>
            </div>
          )}

          {phase === 'plan' && (
            <>
              <div className="splitplan">
                <div className="splitplan__row">
                  <span className="splitplan__label">引擎</span>
                  <span className="splitplan__value splitplan__value--row">
                    <span className="splitplan__model">{engine === 'novel' ? '小说引擎' : '剧本引擎'}</span>
                    <span className="splitplan__count">
                      {engine === 'novel'
                        ? '直接读小说原文拆分镜；不需要先转剧本。'
                        : '先转剧本稿，再按剧本拆镜。'}
                    </span>
                  </span>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">素材</span>
                  <span className="splitplan__value splitplan__value--row">
                    {loading || !preparation ? (
                      '计算中…'
                    ) : preparation.source === 'novel' ? (
                      <>
                        <span className="splitplan__model">小说原文</span>
                        <span className="splitplan__count">
                          {`${preparation.sourceStats.chapters ?? 0} 章 · 对白 ${preparation.sourceStats.dialogueChars} 字（${Math.round(preparation.sourceStats.dialogueRatio * 100)}%）· 叙述 ${preparation.sourceStats.narrationChars} 字`}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="splitplan__model">剧本稿</span>
                        <span className="splitplan__count">
                          {`${preparation.sourceStats.scenes ?? 0} 场 · 台词 ${preparation.sourceStats.dialogueChars} 字（${Math.round(preparation.sourceStats.dialogueRatio * 100)}%）· 动作 ${preparation.sourceStats.actionChars ?? 0} 字`}
                        </span>
                      </>
                    )}
                  </span>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">段长</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="segdur">
                      {allowedTargets.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`segdur__item${target === value ? ' segdur__item--active' : ''}`}
                          disabled={busy || Boolean(videoCapability && value > videoCapability.maxSeconds)}
                          title={videoCapability && value > videoCapability.maxSeconds ? `「${videoCapability.providerName}」单次最长 ${videoCapability.maxSeconds} 秒` : undefined}
                          onClick={() => {
                            setTarget(value);
                            setCount(null);
                          }}
                        >
                          {value} 秒
                        </button>
                      ))}
                    </div>
                    <span className="splitplan__count">
                      {preparation ? `每段 ${expectedShots(target)} 镜` : '—'}
                      {videoCapability ? ` · 当前视频服务最长 ${videoCapability.maxSeconds} 秒` : ''}
                    </span>
                  </div>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">画幅</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="segdur">
                      {ASPECTS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={`segdur__item${aspect === option.value ? ' segdur__item--active' : ''}`}
                          disabled={busy || aspectSaving}
                          onClick={() => void changeAspect(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <span className="splitplan__count">写回本集，拆镜提示词与出片都按它</span>
                  </div>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">前文承接</span>
                  <label className="splitplan__value"><input type="checkbox" aria-label="引用前集已核验地点与时间" checked={inheritPrevious} onChange={event => setInheritPrevious(event.target.checked)} />在本集开头延续时，引用前集已核验的地点与时间。</label>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">表演</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="segdur">
                      {PERFORMANCE_MODES.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`segdur__item${performance === value ? ' segdur__item--active' : ''}`}
                          onClick={() => setPerformance(value)}
                        >
                          {PERFORMANCE_LABEL[value]}
                        </button>
                      ))}
                    </div>
                    <span className="splitplan__count">{PERFORMANCE_CAPTION[performance]}</span>
                  </div>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">台词</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="segdur">
                      {DIALOGUE_MODES.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`segdur__item${dialogue === value ? ' segdur__item--active' : ''}`}
                          onClick={() => setDialogue(value)}
                        >
                          {DIALOGUE_LABEL[value]}
                        </button>
                      ))}
                    </div>
                    <span className="splitplan__count">
                      {preparation?.sourceStats ? `超 ${SHOT_LINE_BUDGET} 字 ${preparation.sourceStats.longLines} 句` : '—'}
                    </span>
                  </div>
                </div>

                {engine === 'classic' && (
                  <div className="splitplan__row">
                    <span className="splitplan__label">武戏</span>
                    <div className="splitplan__value splitplan__value--row">
                      <div className="segdur">
                        <button
                          type="button"
                          className={`segdur__item${combat ? '' : ' segdur__item--active'}`}
                          onClick={() => setCombat(false)}
                        >
                          关
                        </button>
                        <button
                          type="button"
                          className={`segdur__item${combat ? ' segdur__item--active' : ''}`}
                          disabled={!canCombat}
                          onClick={() => setCombat(true)}
                        >
                          开
                        </button>
                      </div>
                      {!canCombat && <span className="splitplan__count">当前技能不带武戏规则</span>}
                    </div>
                  </div>
                )}

                {engine === 'novel' && (
                  <>
                    <div className="splitplan__row">
                      <span className="splitplan__label">拓展</span>
                      <div className="splitplan__value splitplan__value--row">
                        <button
                          type="button"
                          className="btn btn--small"
                          onClick={() => setExtensionOpen((value) => !value)}
                        >
                          {extensionOpen ? '收起' : '选择'}（{extensionCount}）
                        </button>
                        <span className="splitplan__count">默认全关；只加载选中的题材与表现模块，本次所有段共用。</span>
                        {extensionCount > 0 && (
                          <button
                            type="button"
                            className="btn btn--small btn--ghost"
                            onClick={() => setExtensions({ genre: null, modules: [] })}
                          >
                            清空
                          </button>
                        )}
                      </div>
                    </div>
                    {extensionOpen && (
                      <div className="splitplan__extpanel">
                        <input
                          className="splitplan__extsearch"
                          value={extensionQuery}
                          onChange={(event) => setExtensionQuery(event.target.value)}
                          placeholder="搜索题材或表现模块"
                          spellCheck={false}
                        />
                        {extensionOptions.length === 0 && <p className="splitplan__count">当前技能没有专项资料。</p>}
                        {genreOptions.length > 0 && (
                          <div className="splitplan__extgroup">
                            <div className="splitplan__exttitle">题材（单选）</div>
                            <label className="splitplan__extitem">
                              <input
                                type="radio"
                                name="split-genre"
                                checked={extensions.genre === null}
                                onChange={() => setExtensions((prev) => ({ ...prev, genre: null }))}
                              />
                              不指定
                            </label>
                            {genreOptions.map((item) => (
                              <label key={item.id} className="splitplan__extitem" title={item.hint}>
                                <input
                                  type="radio"
                                  name="split-genre"
                                  checked={extensions.genre === item.id}
                                  onChange={() => setExtensions((prev) => ({ ...prev, genre: item.id }))}
                                />
                                {item.label}
                                <span className="splitplan__count">{item.hint}</span>
                              </label>
                            ))}
                          </div>
                        )}
                        {[...moduleGroups.entries()].map(([group, items]) => (
                          <div key={group} className="splitplan__extgroup">
                            <div className="splitplan__exttitle">{group}</div>
                            {items.map((item) => (
                              <label key={item.id} className="splitplan__extitem" title={item.hint}>
                                <input
                                  type="checkbox"
                                  checked={extensions.modules.includes(item.id)}
                                  onChange={() => toggleModule(item.id)}
                                />
                                {item.label}
                                <span className="splitplan__count">{item.hint}</span>
                              </label>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <div className="splitplan__row splitplan__row--top">
                  <span className="splitplan__label">系统提示词</span>
                  <div className="splitplan__value">
                    <textarea
                      className="splitplan__custom"
                      rows={2}
                      maxLength={2000}
                      placeholder="例如：所有镜头都用固定机位，不要推拉"
                      value={extraPrompt}
                      onChange={(event) => setExtraPrompt(event.target.value)}
                    />
                  </div>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">期望段数</span>
                  <div className="splitplan__value splitplan__value--row">
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={!preparation || count === null || count <= 1}
                      onClick={() => {
                        if (!preparation) return;
                        setCount(value => Math.max(1, (value ?? 1) - 1));
                      }}
                    >
                      −
                    </button>
                    <span className="splitplan__num">{preparation ? count ?? '自动' : '—'}</span>
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={!preparation || (count !== null && count >= 80)}
                      onClick={() => {
                        if (!preparation) return;
                        setCount(value => Math.min(80, value === null ? 1 : value + 1));
                      }}
                    >
                      ＋
                    </button>
                    <span className="splitplan__count">
                      {preparation ? snapshot?.grouping ? `剧情分析后：${snapshot.blocks.length} 段 · 成片 ${duration(snapshot.blocks.length * target * 1000)}` : '分析剧情后，按连续场景与完整事件确定分段' : '—'}
                    </span>
                    {preparation && count !== null && (
                      <button type="button" className="btn btn--small btn--ghost" onClick={() => setCount(null)}>
                        按剧情自动分段
                      </button>
                    )}
                  </div>
                </div>

                <p className="splitplan__count">生成后可逐段打开镜头核对，再选择另存一套或覆盖已有分镜。</p>

                <div className="splitplan__row splitplan__row--top">
                  <label className="splitplan__label" htmlFor="split-provider">模型</label>
                  <div className="splitplan__value splitplan__models">
                    <div className="splitplan__model-fields">
                      <select id="split-provider" aria-label="拆镜模型服务" value={providerId} disabled={busy || !config} onChange={(event) => { setProviderId(event.target.value); setModelName(null); setError(null); }}>
                        <option value="">跟随设置</option>
                        {config?.providers.filter((provider) => provider.kind === 'llm').map((provider) => (
                          <option key={provider.id} value={provider.id} disabled={!provider.hasKey}>
                            {provider.name} · {provider.model}{provider.hasKey ? '' : '（缺 API Key）'}
                          </option>
                        ))}
                      </select>
                      <input id="split-model" aria-label="拆镜模型名称" value={model.name} disabled={busy || !model.selection} maxLength={120} spellCheck={false} placeholder="模型名称" onChange={(event) => { setModelName(event.target.value); setError(null); }} />
                    </div>
                    <div className="splitplan__value--row">
                      <span className={model.ready ? 'splitplan__count' : 'splitplan__model splitplan__model--bad'}>{model.label}</span>
                      <button type="button" className="btn btn--small btn--ghost" onClick={onOpenSettings} disabled={busy}>管理模型</button>
                    </div>
                    <span className="splitplan__count">本次分析与生成使用此模型。切换后需重新分析剧情。</span>
                  </div>
                </div>
              </div>

            </>
          )}


          {phase === 'review' && appliedResult && (
            <div className="notice">
              <strong>生成完成后已自动存入「{appliedResult.setLabel}」</strong>
              <p>
                {appliedResult.created} 段 · {appliedShots} 镜已经写进分镜库，原来的套原样保留。
                要改内容去分镜页逐段编辑即可。
              </p>
              {aliasedNames.length > 0 && (
                <p>
                  检查层把 {aliasedNames.length} 个叫法归并到已有资产：
                  {aliasedNames.slice(0, 4).join('、')}
                  {aliasedNames.length > 4 ? ` 等 ${aliasedNames.length} 个` : ''}。
                </p>
              )}
              {appliedCheck?.warning && (
                <p>资产名判定没有完成：{appliedCheck.warning}。本次照常落库，缺失提醒保留。</p>
              )}
            </div>
          )}
          {phase === 'review' && jobDetail?.applyError && (
            <div className="notice notice--error">
              <strong>自动存入没成功</strong>
              <p>{jobDetail.applyError}</p>
              <p>草稿还在，可以在这里手动写入；如果原因是原文或资产变了，请重新分析。</p>
            </div>
          )}
          {phase === 'review' && preparation && !appliedResult && (
                <div className="splitplan__row">
                  <span className="splitplan__label">写入</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="writemode">
                      <button
                        type="button"
                        className={`writemode__opt${replaceMode ? '' : ' writemode__opt--active'}`}
                        disabled={busy}
                        onClick={() => setWriteMode('new')}
                      >
                        {preparation && preparation.existingSets > 0 ? `另存第 ${nextSetSeq} 套` : '存为第一套'}
                      </button>
                      {preparation?.activeSetId && (
                        <button
                          type="button"
                          className={`writemode__opt${replaceMode ? ' writemode__opt--active' : ''}`}
                          disabled={busy || !fullCoverage}
                          onClick={() => setWriteMode('replace')}
                        >
                          覆盖{preparation.activeSetLabel ?? '当前这套'}
                        </button>
                      )}
                    </div>
                    <span
                      className={`splitplan__count${replaceMode && preparation && preparation.existingVideos > 0 ? ' splitplan__count--warn' : ''}`}
                    >
                      {writeHint}
                    </span>
                  </div>
                </div>

          )}
          {phase === 'review' && jobDetail?.sourceIssue && <div className="notice notice--error">{jobDetail.sourceIssue}</div>}
          {phase === 'review' && snapshot && <details className="splitfacts__review"><summary>查看本次固定的剧情规划与原文</summary><SplitFactEditor snapshot={snapshot} /></details>}

          {resumeJobId && !jobDetail && loading && (
            <div className="placeholder">读取任务结果…</div>
          )}

          {phase === 'review' && (!resumeJobId || jobDetail) && (
            <div className="splitrows splitrows--review">
              {rows.length === 0 && <div className="placeholder">没有生成任何段落</div>}
              {rows.map((row, index) => {
                const draft = row.draft;
                const open = Boolean(expanded[row.key]);
                return (
                  <article
                    className={`splitcard${row.status === 'error' ? ' splitcard--error' : ''}${
                      draft?.problem ? ' splitcard--bad' : ''
                    }`}
                    key={row.key}
                  >
                    <div className="splitcard__head">
                      <span className="splitrow__seq">{pad(index + 1)}</span>
                      <button
                        type="button"
                        className="splitcard__title"
                        aria-expanded={open}
                        onClick={() => setExpanded((prev) => ({ ...prev, [row.key]: !open }))}
                      >
                        {draft?.title ?? row.block.preview}
                      </button>
                      <span className="splitrow__meta">
                        {row.status === 'error'
                          ? '失败'
                          : draft
                            ? `${draft.shots.length}/${draft.expectedShots} 镜 · ${duration(draft.totalMs)}${
                                draft.repaired ? ' · 时长已修正' : ''
                              }`
                            : '未生成'}
                      </span>
                      <div className="splitcard__actions">
                        <button
                          type="button"
                          className="btn btn--small btn--ghost"
                          disabled={busy || !snapshot || Boolean(jobDetail?.sourceIssue) || row.status === 'running'}
                          onClick={() => void retry(index)}
                        >
                          {row.status === 'running' ? '生成中…' : '重新生成'}
                        </button>

                      </div>
                    </div>

                    {row.status === 'error' && (
                      <div className="splitcard__note splitcard__note--error" title={row.error ?? undefined}>
                        {row.error ?? '这一段没有生成成功'}
                      </div>
                    )}

                    {row.status !== 'error' && draft?.problem && (
                      <div className="splitcard__note splitcard__note--warn">{draft.problem}</div>
                    )}

                    {row.status !== 'error' && draft && (draft.missing?.length ?? 0) > 0 && (
                      <div className="splitcard__note splitcard__note--missing">
                        缺资产：{(draft.missing ?? []).join('、')}
                      </div>
                    )}

                    {row.status !== 'error' && draft && (draft.issues?.length ?? 0) > 0 && (
                      <div className="splitcard__note splitcard__note--check">
                        检查发现 {draft.issues.length} 条：
                        {draft.issues
                          .slice(0, 3)
                          .map((issue) => (issue.shotSeq ? `第 ${issue.shotSeq} 镜 ` : '') + issue.message)
                          .join('；')}
                        {draft.issues.length > 3 ? `；还有 ${draft.issues.length - 3} 条` : ''}
                      </div>
                    )}

                    {open && draft && (
                      <div className="splitcard__body">
                        <div className="splitcard__carry">
                          <span>承上：{draft.carryIn ?? '—'}</span>
                          <span>衔接：{draft.carryOut ?? '—'}</span>
                        </div>
                        {draft.combatBible && (
                          <div className="splitcard__bible">
                            <span className="splitcard__biblelabel">武戏设定</span>
                            <p>{draft.combatBible}</p>
                          </div>
                        )}
                        {draft.soundscape && (
                          <div className="splitcard__bible">
                            <span className="splitcard__biblelabel">音景</span>
                            <p>{draft.soundscape}</p>
                          </div>
                        )}
                        {draft.music && (
                          <div className="splitcard__bible">
                            <span className="splitcard__biblelabel">配乐</span>
                            <p>{draft.music}</p>
                          </div>
                        )}
                        <table className="shottable">
                          <thead>
                            <tr>
                              <th>镜号</th>
                              <th>时长</th>
                              <th>景别 / 机位</th>
                              <th>光线 / 情绪</th>
                              <th>画面与动作</th>
                              <th>资产</th>
                              <th>对白 / 音效</th>
                            </tr>
                          </thead>
                          <tbody>
                            {draft.shots.map((shot, shotIndex) => (
                              <tr key={`${row.key}_${shotIndex}`}>
                                <td>{pad(shotIndex + 1)}</td>
                                <td>{seconds(shot.durationMs)}</td>
                                <td>{[shot.shotSize, shot.camera].filter(Boolean).join(' / ') || '—'}</td>
                                <td>{[
                                  shot.lighting ? `光线：${shot.lighting}` : '',
                                  shot.mood ? `情绪：${shot.mood}` : '',
                                ].filter(Boolean).join('；') || '—'}</td>
                                <td>{shot.action || '—'}
                                  {snapshot && <details className="splitshot-source"><summary>查看本镜原文依据</summary>
                                    <p>场景：{snapshot.facts.scenes.find((scene) => scene.id === shot.sceneId)?.location ?? '地点待确定'} · 出场：{snapshot.facts.entities.filter((entity) => shot.entityIds?.includes(entity.id)).map((entity) => entity.name).join('、') || '—'}</p>
                                    <blockquote>{snapshot.spans.filter((span) => shot.sourceSpanIds?.includes(span.id)).map((span) => span.text).join('\n')}</blockquote>
                                  </details>}
                                </td>
                                <td className="shottable__cast">
                                  {(shot.cast?.length ?? 0) > 0 ? (
                                    (shot.cast ?? []).map((name) => (
                                      <span className="castchip" key={name}>
                                        @{name}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="castchip castchip--none">—</span>
                                  )}
                                </td>
                                <td>
                                  {[shot.dialogue ? `对白：${shot.dialogue}` : '', shot.sfx ? `音效：${shot.sfx}` : '']
                                    .filter(Boolean)
                                    .join('；') || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* 形变胶囊挂在对话框（定位基准）下：量的是正文区域，展开后仍不覆盖头部与底栏 */}
        {phase === 'run' && running && runMorph && (
          <div
            ref={capsuleRef}
            className={`splitcapsule splitcapsule--${capsule.phase}${runActive ? ' glow' : ''}`}
            style={capsule.geometry ? {
              left: capsule.geometry.left,
              top: capsule.geometry.top,
              right: 'auto',
              bottom: 'auto',
              width: capsule.geometry.width,
              height: capsule.geometry.height,
              borderRadius: capsule.geometry.radius,
            } : undefined}
          >
            {runActive && (
              <>
                <div className="glow__halo" aria-hidden="true" />
                <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
              </>
            )}
            <div className="splitcapsule__scroll">
              <div className="splitcapsule__morph">{runPanelNode}</div>
            </div>
          </div>
        )}

        <footer className="dialog__foot">
          <span className="shotcount">
            {resumeJobId && !jobDetail
              ? '读取中…'
              : phase === 'plan'
                ? preparation
                  ? '开始后关窗转后台，规划与生成都在任务里跑'
                  : '—'
                : phase === 'run'
                ? '关掉窗口不会中断，任务页随时能回来看'
                : appliedResult
                ? `${appliedResult.created} 段已存入「${appliedResult.setLabel}」`
                : (
                    <>
                      {writable.length} 段可保存
                      {skipped > 0 && <span className="shotcount__skip"> · {skipped} 段待处理，可先保存其余草稿</span>}
                    </>
                  )}
          </span>

          <div className="dialog__actions">
            {phase === 'plan' && (
              <button key="cancel" type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
                取消
              </button>
            )}

            {phase === 'review' && appliedResult && (
              <button type="button" className="btn btn--primary" onClick={() => onApplied(appliedResult)}>
                去分镜查看
              </button>
            )}

            {phase === 'review' && !appliedResult && (
              <>
                {!resumeJobId && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      setPhase('plan');
                      setRows([]);
                      setExpanded({});
                    }}
                  >
                    返回上一步
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy || !canApply}
                  onClick={() => void apply()}
                >
                  {busy
                    ? '保存中…'
                    : !fullCoverage
                      ? `保存草稿（${writable.length} 段）`
                    : replaceMode
                      ? `覆盖${preparation?.activeSetLabel ?? '当前这套'}（${writable.length} 段）`
                      : preparation
                        ? `存为第 ${nextSetSeq} 套（${writable.length} 段）`
                        : `另存一套（${writable.length} 段）`}
                </button>
              </>
            )}

            {/* 触发按钮跨 plan / run 两态复用同一个节点：形变起点的矩形才不会丢 */}
            {phase !== 'review' && (
              <button
                key="primary"
                type="button"
                ref={startRef}
                className={phase === 'plan' ? 'btn btn--primary' : 'btn btn--ghost'}
                disabled={phase === 'plan' && (loading || !preparation || !model.ready || busy || aspectSaving)}
                title={phase === 'plan'
                  ? loading || !preparation ? '正在读取分集信息' : !model.ready ? model.label : undefined
                  : undefined}
                onClick={phase === 'plan'
                  ? () => void analyze()
                  : () => {
                      if (running && onBackground) dismissRun(() => onBackground(running.jobId));
                      else dismissRun(onClose);
                    }}
              >
                {phase === 'plan'
                  ? primaryActionLabel
                  : onBackground
                    ? '转入后台'
                    : '关闭面板'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
