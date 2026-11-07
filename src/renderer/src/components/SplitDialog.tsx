import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  ConfigView,
  SplitApplyResult,
  SplitBlock,
  SplitJobDetail,
  SplitPlan,
  SplitSegmentDraft,
  SplitSnapshotView,
} from '../../../shared/contract';
import type { DialogueMode, PerformanceMode } from '../../../shared/modes.mjs';
import {
  DIALOGUE_LABEL,
  DIALOGUE_MODES,
  PERFORMANCE_CAPTION,
  PERFORMANCE_LABEL,
  PERFORMANCE_MODES,
} from '../../../shared/modes.mjs';
import { capacityOf, SHOT_LINE_BUDGET } from '../../../shared/split.mjs';
import { messageOf } from '../lib/errors';
import { validateFactPlan } from '../../../shared/split-provenance.mjs';
import { semanticReviewAllowsSave } from '../../../shared/split-review.mjs';
import { SplitReview } from './SplitReview';
import { SplitFactEditor } from './SplitFactEditor';

const TARGETS = [15, 20, 30];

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

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function SplitDialog({
  episodeId,
  defaultDuration,
  reviewJobId = null,
  onClose,
  onApplied,
  onBackground,
  onOpenSettings,
}: {
  episodeId: string;
  defaultDuration: number;
  /** 从任务页打开：直接看这次后台拆镜的结果，不再重新生成 */
  reviewJobId?: string | null;
  onClose: () => void;
  onApplied: (result: SplitApplyResult) => void;
  /** 已转后台：调用方关掉对话框并提示去「任务」看 */
  onBackground?: (jobId: string) => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const [phase, setPhase] = useState<Phase>(reviewJobId ? 'review' : 'plan');
  const [target, setTarget] = useState(TARGETS.includes(defaultDuration) ? defaultDuration : 30);
  const [inheritPrevious, setInheritPrevious] = useState(true);
  const [count, setCount] = useState<number | null>(null);
  /** 写入方式：另存一套（默认，旧的不动）还是覆盖当前那套 */
  const [writeMode, setWriteMode] = useState<'new' | 'replace'>('new');
  const [performance, setPerformance] = useState<PerformanceMode>('normal');
  const [dialogue, setDialogue] = useState<DialogueMode>('locked');
  const [combat, setCombat] = useState(false);
  const [combatSkill, setCombatSkill] = useState<{ label: string; ok: boolean } | null>(null);
  const [extraPrompt, setExtraPrompt] = useState('');
  const [plan, setPlan] = useState<SplitPlan | null>(null);
  const [jobDetail, setJobDetail] = useState<SplitJobDetail | null>(null);
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<SplitSnapshotView | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const previewCount = count ?? snapshot?.grouping?.actualCount ?? plan?.segmentCount ?? 1;
  const analysisRequest = useRef<string | null>(null);
  const factErrors = useMemo(() => snapshot ? validateFactPlan(snapshot.facts, snapshot.blocks, snapshot.spans, snapshot.assets, snapshot.priorContext) : [], [snapshot]);

  useEffect(() => {
    if (reviewJobId) return;
    if (analysisRequest.current) {
      const id = analysisRequest.current;
      analysisRequest.current = null;
      void window.starmix.cancelSplitSnapshot(id);
      setBusy(false);
    }
    setSnapshot(null);
    setConfirmed(false);
  }, [episodeId, target, count, performance, dialogue, combat, extraPrompt, inheritPrevious, reviewJobId]);
  useEffect(() => () => {
    if (analysisRequest.current) void window.starmix.cancelSplitSnapshot(analysisRequest.current);
  }, []);

  const model = useMemo(() => {
    if (!config) return { ready: false, label: '读取配置…' };
    const binding = config.bindings.find((item) => item.task === 'shot-split');
    const providerId = binding?.providerId ?? config.defaultProviderId ?? null;
    const provider = config.providers.find((item) => item.id === providerId) ?? null;
    if (!provider) return { ready: false, label: '还没有可用模型' };
    if (provider.kind !== 'llm') return { ready: false, label: `「${provider.name}」不是 LLM 服务` };
    if (!provider.hasKey) return { ready: false, label: `「${provider.name}」缺 API Key` };
    return { ready: true, label: `${provider.name} · ${binding?.model ?? provider.model}` };
  }, [config]);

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
    if (reviewJobId) return;
    let cancelled = false;
    setLoading(true);
    window.starmix
      .prepareSplit(episodeId, target, count)
      .then((next) => {
        if (cancelled) return;
        setPlan(next);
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
  }, [episodeId, target, count, reviewJobId]);

  // 武戏开关跟着技能走：技能没声明 combat，开关点了也不会有规则拼进去（COCO-38）
  useEffect(() => {
    let cancelled = false;
    window.starmix
      .listSkills()
      .then((list) => {
        if (cancelled) return;
        const active = list.find((item) => item.task === 'shot-split' && item.active) ?? null;
        setCombatSkill(active ? { label: active.label, ok: active.provides.includes('combat') } : null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // 任务页打开结果：草稿与失败段都在 job.output_json 里，不再重新调模型
  useEffect(() => {
    if (!reviewJobId) return;
    let cancelled = false;
    setLoading(true);
    window.starmix
      .getSplitJob(reviewJobId)
      .then((job) => {
        if (cancelled) return;
        setJobDetail(job);
        setSnapshot(job.snapshot);
        setTarget(job.durationTarget);
        setPerformance(job.performanceMode);
        setDialogue(job.dialogueMode);
        setCombat(job.combat);
        setInheritPrevious(job.snapshot?.priorContext?.enabled !== false);
        setExtraPrompt(job.extraPrompt ?? '');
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
  }, [reviewJobId]);

  // 写入目标取当前套数；镜头和来源仍取任务冻结的规划，不重新切分任务。
  useEffect(() => {
    if (!jobDetail) return;
    let cancelled = false;
    window.starmix.prepareSplit(episodeId, jobDetail.durationTarget, null)
      .then((current) => { if (!cancelled) setPlan(current); })
      .catch(() => { if (!cancelled) setPlan(null); });
    return () => { cancelled = true; };
  }, [episodeId, jobDetail?.id, jobDetail?.durationTarget]);

  const patch = useCallback((index: number, next: Partial<Row>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...next } : row)));
  }, []);

  const analyze = async (): Promise<void> => {
    if (!plan) return;
    const requestId = crypto.randomUUID();
    analysisRequest.current = requestId;
    setBusy(true);
    setError(null);
    setConfirmed(false);
    try {
      const next = await window.starmix.prepareSplitSnapshot({ requestId, episodeId, durationTarget: plan.durationTarget,
        inheritPrevious, count, performanceMode: performance, dialogueMode: dialogue, combat, extraPrompt: extraPrompt.trim() || null });
      if (analysisRequest.current === requestId) setSnapshot(next);
    } catch (cause) {
      if (analysisRequest.current === requestId) setError(message(cause));
    } finally {
      if (analysisRequest.current === requestId) { analysisRequest.current = null; setBusy(false); }
    }
  };

  const cancelAnalysis = (): void => {
    const id = analysisRequest.current;
    if (!id) return;
    analysisRequest.current = null;
    setBusy(false);
    void window.starmix.cancelSplitSnapshot(id).catch((cause: unknown) => setError(message(cause)));
  };

  const start = async (): Promise<void> => {
    if (!plan || !snapshot || !confirmed || factErrors.length) return;
    setBusy(true);
    setError(null);
    try {
      // 只负责起任务，不在这里等：进度与草稿都在「任务」里
      const { jobId } = await window.starmix.startSplitJob({
        snapshotId: snapshot.id, inheritPrevious,
        facts: snapshot.facts,
        episodeId,
        durationTarget: plan.durationTarget,
        count,
        performanceMode: performance,
        dialogueMode: dialogue,
        combat,
        extraPrompt: extraPrompt.trim() || null,
      });
      onBackground?.(jobId);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (index: number): Promise<void> => {
    const jobId = jobDetail?.id ?? reviewJobId;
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

  const reviewDraft = async (index: number, reviewId?: string, note?: string): Promise<void> => {
    const id = jobDetail?.id ?? reviewJobId;
    if (!id) return;
    setBusy(true); setError(null);
    try {
      const next = reviewId ? await window.starmix.acceptSplitReview(id, rows[index].block.index, reviewId, note ?? '')
        : await window.starmix.retrySplitReview(id, rows[index].block.index);
      setJobDetail(next);
      setRows(next.blocks.map(block => {
        const draft = next.drafts.find(item => item.seq === block.index) ?? null;
        const failure = next.errors.find(item => item.seq === block.index);
        return { key: `job${block.index}`, block, draft, status: draft ? 'done' : failure ? 'error' : 'pending', error: failure?.message ?? null };
      }));
      const failure = next.errors.find(item => item.seq === rows[index].block.index);
      if (failure) setError(failure.message);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  };

  const writable = rows.filter((row) => row.status === 'done' && row.draft && !row.draft.problem && !row.draft.issues?.some((issue) => issue.level === 'must') && (!snapshot?.reviewRequired || semanticReviewAllowsSave(row.draft.review)));
  const skipped = rows.length - writable.length;
  const complete = rows.length > 0 && skipped === 0 && Boolean(snapshot) && !jobDetail?.sourceIssue;

  const apply = async (): Promise<void> => {
    if (!complete || !snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const useReplace = writeMode === 'replace' && Boolean(plan?.activeSetId);
      const result = await window.starmix.applySplit({
        snapshotId: snapshot.id,
        episodeId,
        durationTarget: jobDetail?.durationTarget ?? plan?.durationTarget ?? target,
        mode: useReplace ? 'replace' : 'new',
        setId: useReplace ? (plan?.activeSetId ?? null) : null,
        items: writable.map((row) => {
          const draft = row.draft as SplitSegmentDraft;
          return {
            snapshotId: draft.snapshotId,
            reviewId: draft.review?.id ?? null,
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

  const nextSetSeq = (plan?.existingSets ?? 0) + 1;
  const replaceMode = writeMode === 'replace' && Boolean(plan?.activeSetId);
  const writeHint = !plan
    ? '—'
    : replaceMode
      ? `会删掉${plan.activeSetLabel ?? '当前这套'}的 ${plan.existingSegments} 段${
          plan.existingVideos > 0 ? `与 ${plan.existingVideos} 条视频` : ''
        }；其他套与段长都不动`
      : plan.existingSegments > 0
        ? `第 ${plan.existingSets} 套的 ${plan.existingSegments} 段原样留着，随时能切回去`
        : '这一档还没有分镜，直接存成第一套';

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="自动拆分">
      <div className="dialog dialog--wide dialog--split">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">
              镜 · 自动拆分
              {plan ? ` · 第 ${plan.episodeSeq} 集` : jobDetail ? ` · 第 ${jobDetail.episodeSeq} 集` : ''}
            </div>
            <h2 className="dialog__title">
              {phase === 'plan' ? '把剧本切成分镜' : '确认后写入'}
            </h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            关闭
          </button>
        </header>

        <div className="dialog__body">
          {error && (
            <div className="alert">
              <strong>操作失败</strong>
              <span>{error}</span>
            </div>
          )}

          {phase === 'plan' && (
            <>
              <div className="splitplan">
                <div className="splitplan__row">
                  <span className="splitplan__label">素材</span>
                  <span className="splitplan__value splitplan__value--row">
                    {loading || !plan ? (
                      '计算中…'
                    ) : plan.source === 'screenplay' ? (
                      <>
                        <span className="splitplan__model">剧本稿</span>
                        <span className="splitplan__count">
                          {plan.screenplay
                            ? `${plan.screenplay.scenes} 场 · 台词 ${plan.screenplay.dialogueChars} 字（${Math.round(
                                plan.screenplay.dialogueRatio * 100,
                              )}%）· 动作 ${plan.screenplay.actionChars} 字`
                            : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="splitplan__model splitplan__model--bad">原文</span>
                        <span className="splitplan__count">
                          {plan.scriptChars} 字 · 约 {duration(plan.estimateMs)}
                        </span>
                        <span className="splitplan__count">没有剧本稿，按朗读速度估的；转成剧本后按台词算更准</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">段长</span>
                  <div className="splitplan__value splitplan__value--row">
                    <div className="segdur">
                      {TARGETS.map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`segdur__item${target === value ? ' segdur__item--active' : ''}`}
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
                      {plan ? `每段 ${plan.expectedShots} 镜 · 台词容量 ${capacityOf(target)} 字` : '—'}
                    </span>
                  </div>
                </div>

                <div className="splitplan__row">
                  <span className="splitplan__label">前文承接</span>
                  <label className="splitplan__value"><input type="checkbox" aria-label="引用前集已核验地点与时间" checked={inheritPrevious} onChange={event => setInheritPrevious(event.target.checked)} />在本集开头延续时，引用前集已核验的地点与时间；分析后显示原文依据。</label>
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
                      {plan?.screenplay ? `超 ${SHOT_LINE_BUDGET} 字 ${plan.screenplay.longLines} 句` : '—'}
                    </span>
                  </div>
                </div>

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
                        disabled={combatSkill?.ok === false}
                        onClick={() => setCombat(true)}
                      >
                        开
                      </button>
                    </div>
                    {combatSkill?.ok === false && (
                      <span className="splitplan__count">{combatSkill.label} 不带武戏规则</span>
                    )}
                  </div>
                </div>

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
                      disabled={!plan || previewCount <= 1}
                      onClick={() => {
                        if (!plan) return;
                        setCount(Math.max(1, previewCount - 1));
                      }}
                    >
                      −
                    </button>
                    <span className="splitplan__num">{plan ? previewCount : '—'}</span>
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={!plan || previewCount >= 80}
                      onClick={() => {
                        if (!plan) return;
                        setCount(Math.min(80, previewCount + 1));
                      }}
                    >
                      ＋
                    </button>
                    <span className="splitplan__count">
                      {plan ? snapshot?.grouping ? `剧情分析后：${snapshot.blocks.length} 段 · 成片 ${duration(snapshot.blocks.length * target * 1000)}` : `分析前初估 ${plan.recommendedSegments} 段 · 最终分段在剧情预览中确认` : '—'}
                    </span>
                    {plan && count !== null && (
                      <button type="button" className="btn btn--small btn--ghost" onClick={() => setCount(null)}>
                        按剧情自动分段
                      </button>
                    )}
                  </div>
                </div>

                <p className="splitplan__count">生成后可审阅全部镜头，再选择另存一套或覆盖已有分镜。</p>

                <div className="splitplan__row">
                  <span className="splitplan__label">模型</span>
                  <span className="splitplan__value splitplan__value--row">
                    <span className={model.ready ? 'splitplan__model' : 'splitplan__model splitplan__model--bad'}>
                      {model.label}
                    </span>
                    {!model.ready && (
                      <button type="button" className="btn btn--small btn--ghost" onClick={onOpenSettings}>
                        去配置
                      </button>
                    )}
                  </span>
                </div>
              </div>

              {plan && plan.blocks.length > 0 && (
                <details className="splitpeek">
                  <summary>分析前的文本粗分（{plan.blocks.length} 块，仅供参考）</summary>
                  <div className="splitpeek__list">
                    {plan.blocks.map((block) => (
                      <div className="splitpeek__row" key={block.index}>
                        <span className="splitpeek__seq">{pad(block.index)}</span>
                        <span className="splitpeek__text">{block.preview}</span>
                        <span className="splitpeek__meta">{seconds(block.estimateMs)}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}


          {phase === 'plan' && snapshot && (
            <>
              <SplitFactEditor snapshot={snapshot} onChange={(facts) => { setSnapshot({ ...snapshot, facts }); setConfirmed(false); }} />
              {factErrors.length > 0 && <div className="notice notice--error">{factErrors.slice(0, 5).join('；')}</div>}
              <label className="splitfacts__confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />已核对原文、场景、完整事件、分段及资产参考；按 {snapshot.blocks.length} 段生成，待确定项保持未指定。</label>
            </>
          )}
          {phase === 'plan' && snapshot?.reviewRequired && <p className="notice">生成后，每段会使用本次固定的模型再发起一次独立剧情审阅，核对地点、人物、事件、台词、连续性和叙事层次；会增加模型调用与等待时间。审阅失败时保留草稿，可只重审。</p>}
          {phase === 'review' && plan && (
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
                        {plan && plan.existingSets > 0 ? `另存第 ${nextSetSeq} 套` : '存为第一套'}
                      </button>
                      {plan?.activeSetId && (
                        <button
                          type="button"
                          className={`writemode__opt${replaceMode ? ' writemode__opt--active' : ''}`}
                          disabled={busy}
                          onClick={() => setWriteMode('replace')}
                        >
                          覆盖{plan.activeSetLabel ?? '当前这套'}
                        </button>
                      )}
                    </div>
                    <span
                      className={`splitplan__count${replaceMode && plan && plan.existingVideos > 0 ? ' splitplan__count--warn' : ''}`}
                    >
                      {writeHint}
                    </span>
                  </div>
                </div>

          )}
          {phase === 'review' && jobDetail?.sourceIssue && <div className="notice notice--error">{jobDetail.sourceIssue}</div>}
          {phase === 'review' && snapshot && <details className="splitfacts__review"><summary>查看本次固定的剧情规划与原文</summary><SplitFactEditor snapshot={snapshot} /></details>}

          {reviewJobId && !jobDetail && loading && (
            <div className="placeholder">读取任务结果…</div>
          )}

          {phase === 'review' && (!reviewJobId || jobDetail) && (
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

                    {draft && snapshot?.reviewRequired && <SplitReview key={draft.review?.id ?? row.key} review={draft.review} sources={snapshot.spans} priorContext={snapshot.priorContext} busy={busy}
                      disabled={Boolean(jobDetail?.sourceIssue) || Boolean(draft.problem)} onRetry={() => void reviewDraft(index)}
                      onAccept={(reviewId, note) => reviewDraft(index, reviewId, note)} />}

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

        <footer className="dialog__foot">
          <span className="shotcount">
            {reviewJobId && !jobDetail
              ? '读取中…'
              : phase === 'plan'
                ? plan
                  ? snapshot ? `${snapshot.blocks.length} 段待生成` : '分段待剧情分析确认'
                  : '—'
                : (
                    <>
                      {writable.length} 段可写入
                      {skipped > 0 && <span className="shotcount__skip"> · {skipped} 段待处理，补齐后保存</span>}
                    </>
                  )}
          </span>

          <div className="dialog__actions">
            {phase === 'plan' && analysisRequest.current && <button type="button" className="btn btn--ghost" onClick={cancelAnalysis}>取消剧情分析</button>}
            {phase === 'plan' && snapshot && !busy && <button type="button" className="btn btn--ghost" onClick={() => void analyze()}>重新分析剧情</button>}
            {phase === 'plan' && (
              <>
                <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={loading || !plan || !model.ready || busy || (Boolean(snapshot) && (!confirmed || factErrors.length > 0))}
                  onClick={() => void (snapshot ? start() : analyze())}
                >
                  {busy ? '分析剧情中…' : snapshot ? '确认规划并生成镜头' : '分析剧情并预览'}
                </button>
              </>
            )}

            {phase === 'review' && (
              <>
                {!reviewJobId && (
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
                  disabled={busy || !complete}
                  onClick={() => void apply()}
                >
                  {busy
                    ? '写入中…'
                    : replaceMode
                      ? `覆盖${plan?.activeSetLabel ?? '当前这套'}（${writable.length} 段）`
                      : plan
                        ? `存为第 ${nextSetSeq} 套（${writable.length} 段）`
                        : `另存一套（${writable.length} 段）`}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
