import { SplitPriorContextView } from './SplitPriorContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { createPortal } from 'react-dom';
import type {
  PendingSegmentView,
  SegmentDetail,
  SegmentSummary,
  ShotAssetView,
  ShotProvenanceView,
  ShotsBoard,
  ShotView,
  SplitEngineId,
  SplitEngineState,
} from '../../../platform/contract';
import { AssetBindDialog } from './AssetBindDialog';
import { SplitDialog } from './SplitDialog';
import { isDefaultModes, modeSummary } from '../contract';
import { expectedShots } from '../contract';
import { messageOf } from '../../../renderer/src/lib/errors';

interface ShotDraft {
  key: string;
  id?: string;
  durationMs: number;
  shotSize: string;
  camera: string;
  lighting: string;
  mood: string;
  action: string;
  dialogue: string;
  sfx: string;
  assets: ShotAssetView[];
  provenance: ShotProvenanceView | null;
}

interface SegmentDraft {
  title: string;
  durationTarget: number;
  carryIn: string;
  carryOut: string;
  /** 段级武戏设定：能量锁定 / 技能表 / 全局。文戏段落为空 */
  combatBible: string;
  /** 整段音景（H3 版拆镜产出）：环境音、拟音、非语言人声 */
  soundscape: string;
  /** 画外配乐（H3 版拆镜产出）：角色听不到的那一层 */
  music: string;
  /** 这一段拆镜时开了武戏；空设定也给一个入口，方便手动补 */
  combat: boolean;
  shots: ShotDraft[];
}

const DURATIONS = [2000, 2500, 3000, 3500, 4000];

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}` : `${(ms / 1000).toFixed(1)}`;
}

function toDraft(detail: SegmentDetail): SegmentDraft {
  return {
    title: detail.title,
    durationTarget: detail.durationTarget,
    carryIn: detail.carryIn ?? '',
    carryOut: detail.carryOut ?? '',
    combatBible: detail.combatBible ?? '',
    soundscape: detail.soundscape ?? '',
    music: detail.music ?? '',
    combat: detail.combat,
    shots: detail.shots.map((shot) => ({
      key: shot.id,
      id: shot.id,
      durationMs: shot.durationMs,
      shotSize: shot.shotSize ?? '',
      camera: shot.camera ?? '',
      lighting: shot.lighting ?? '',
      mood: shot.mood ?? '',
      action: shot.action,
      dialogue: shot.dialogue ?? '',
      sfx: shot.sfx ?? '',
      assets: shot.assets,
      provenance: shot.provenance,
    })),
  };
}

function emptyShot(): ShotDraft {
  return {
    key: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    durationMs: 3000,
    shotSize: '',
    camera: '',
    lighting: '',
    mood: '',
    action: '',
    dialogue: '',
    sfx: '',
    assets: [],
    provenance: null,
  };
}

function shotSourceBrief(source: ShotProvenanceView): string {
  return [
    source.scene ?? '地点待确定',
    source.entities.join('、'),
    source.beats.find((beat) => beat.event)?.event,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ShotsView({
  episodeId,
  projectId,
  splitEngine,
  onBack,
  onChanged,
  onDirtyChange,
  onOpenSettings,
  onOpenAssets,
  onOpenScript,
}: {
  episodeId: string;
  projectId: string;
  splitEngine: SplitEngineId;
  onBack: () => void;
  onChanged: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenSettings: () => void;
  /** 缺资产提示的「去图里补建」：跳到资产页建人 */
  onOpenAssets: () => void;
  /** 剧本引擎下还没有剧本稿时，跳到「文」页转换 */
  onOpenScript: () => void;
}): JSX.Element {
  const [board, setBoard] = useState<ShotsBoard | null>(null);
  const [sourceState, setSourceState] = useState<SplitEngineState | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const durationRef = useRef<number | null>(null);
  /** 当前打开的是这一档的哪一套分镜 */
  const [setId, setSetId] = useState<string | null>(null);
  const setIdRef = useRef<string | null>(null);
  const [confirmDropSet, setConfirmDropSet] = useState(false);
  const [activeId, setActiveId] = useState('');
  const [detail, setDetail] = useState<SegmentDetail | null>(null);
  const [draft, setDraft] = useState<SegmentDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const reviewEditor = useRef({ activeId, draft });
  reviewEditor.current = { activeId, draft };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingSeg, setPendingSeg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [bindingShot, setBindingShot] = useState<ShotView | null>(null);
  const [backConfirm, setBackConfirm] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const loadBoard = useCallback(
    async (prefer?: string, wanted?: number | null, wantedSet?: string | null) => {
      // 没指定档/套就沿用当前的；首次加载时 ref 是 null，由主进程挑（默认档 → 默认套）
      const next = await window.starmix.getShotsBoard(
        episodeId,
        wanted === undefined ? durationRef.current : wanted,
        wantedSet === undefined ? setIdRef.current : wantedSet,
      );
      durationRef.current = next.durationTarget;
      setIdRef.current = next.activeSetId;
      setDuration(next.durationTarget);
      setSetId(next.activeSetId);
      setBoard(next);
      setActiveId((prev) => {
        const wantedId = prefer ?? prev;
        return next.segments.some((item) => item.id === wantedId) ? wantedId : (next.segments[0]?.id ?? '');
      });
      return next;
    },
    [episodeId],
  );

  useEffect(() => {
    void loadBoard().catch(fail);
  }, [loadBoard, fail]);

  useEffect(() => {
    let cancelled = false;
    setSourceState(null);
    window.starmix
      .getSplitSourceState(episodeId, splitEngine)
      .then((next) => {
        if (!cancelled) setSourceState(next);
      })
      .catch(() => {
        if (!cancelled) setSourceState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [episodeId, splitEngine]);

  useEffect(() => {
    if (!activeId) {
      setDetail(null);
      setDraft(null);
      setDirty(false);
      return;
    }
    let cancelled = false;
    window.starmix
      .getSegmentDetail(activeId)
      .then((next) => {
        if (cancelled || !next) return;
        setDetail(next);
        setDraft(toDraft(next));
        setDirty(false);
        setConfirmDelete(false);
      })
      .catch(fail);
    return () => {
      cancelled = true;
    };
  }, [activeId, fail]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const totalShots = useMemo(
    () => (board ? board.segments.reduce((sum, segment) => sum + segment.shotCount, 0) : 0),
    [board],
  );

  /** 顶部只列真的存过分镜的档位，空档不占位置 */
  const visibleDurations = useMemo(
    () => (board?.durationSets ?? []).filter((item) => item.segmentCount > 0),
    [board],
  );

  const targetMs = (draft?.durationTarget ?? 30) * 1000;
  const expected = expectedShots(draft?.durationTarget ?? 30);
  const totalMs = draft ? draft.shots.reduce((sum, shot) => sum + shot.durationMs, 0) : 0;
  const countOk = Boolean(draft) && (draft?.shots.length ?? 0) === expected;
  const sumOk = Boolean(draft) && totalMs === targetMs;
  const valid = countOk && sumOk;

  const patchShot = (key: string, patch: Partial<ShotDraft>): void => {
    setDraft((prev) =>
      prev ? { ...prev, shots: prev.shots.map((shot) => (shot.key === key ? { ...shot, ...patch } : shot)) } : prev,
    );
    setDirty(true);
  };

  const applyDetail = (next: SegmentDetail): void => {
    setDetail(next);
    setDraft(toDraft(next));
    setDirty(false);
    void loadBoard(next.id).catch(fail);
    onChanged();
  };

  const save = async (): Promise<void> => {
    if (!draft || !detail) return;
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.saveSegment(detail.id, {
        title: draft.title,
        durationTarget: draft.durationTarget,
        carryIn: draft.carryIn || null,
        carryOut: draft.carryOut || null,
        combatBible: draft.combatBible || null,
        soundscape: draft.soundscape || null,
        music: draft.music || null,
        shots: draft.shots.map((shot) => ({
          id: shot.id,
          durationMs: shot.durationMs,
          shotSize: shot.shotSize || null,
          camera: shot.camera || null,
          lighting: shot.lighting || null,
          mood: shot.mood || null,
          action: shot.action,
          dialogue: shot.dialogue || null,
          sfx: shot.sfx || null,
        })),
      });
      applyDetail(next);
      setToast(next.isValid ? `已保存：${next.shotCount} 镜 · ${seconds(next.totalMs)} 秒` : '已保存，但校验未通过');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const addSegment = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.createSegment(
        episodeId,
        duration ?? board?.defaultDuration ?? 30,
      );
      setActiveId(next.id);
      await loadBoard(next.id);
      setToast('已新增段落');
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const regeneratePending = async (item: PendingSegmentView): Promise<void> => {
    if (!board?.activeSetId) return;
    setBusy(true);
    setError(null);
    try {
      const segmentId = await window.starmix.regenerateSetSegment(board.activeSetId, item.sourceIndex);
      await loadBoard(segmentId);
      setToast(`第 ${item.sourceIndex} 段已重新生成并存入`);
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const switchDuration = (next: number): void => {
    if (next === duration) return;
    if (dirty) {
      setToast('先保存本段，再切换段长');
      return;
    }
    // 换档后由主进程挑这一档默认打开的那套，不沿用上一档的 setId
    void loadBoard('', next, null).catch(fail);
  };

  /** 切到同一档的另一套分镜；顺手记成默认打开的 */
  const switchSet = (next: string): void => {
    if (!next || next === setId) return;
    if (dirty) {
      setToast('先保存本段，再切换分镜套');
      return;
    }
    setConfirmDropSet(false);
    void window.starmix
      .activateSegmentSet(next)
      .then(() => loadBoard('', duration, next))
      .catch(fail);
  };

  /** 删掉当前这一套：段、镜头、视频记录与文件一起清，删完退回剩下那套 */
  const dropSet = async (): Promise<void> => {
    if (!board?.activeSetId) return;
    if (!confirmDropSet) {
      setConfirmDropSet(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await window.starmix.deleteSegmentSet(board.activeSetId);
      setConfirmDropSet(false);
      setActiveId('');
      await loadBoard('', duration, null);
      setToast('已删除这一套分镜');
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const removeSegment = async (): Promise<void> => {
    if (!detail) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await window.starmix.deleteSegment(detail.id);
      setConfirmDelete(false);
      setActiveId('');
      await loadBoard('');
      setToast('段落已删除');
      onChanged();
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const exportMarkdown = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await window.starmix.exportShotsMarkdown(episodeId, duration ?? board?.durationTarget ?? 30);
      if (result.filePath) {
        const name = result.filePath.split(/[\\/]/).pop() ?? result.filePath;
        setToast(`已导出：${name}`);
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const seedCanvas = async (): Promise<void> => {
    if (!board) return;
    setBusy(true);
    setError(null);
    try {
      const stats = await window.starmix.seedEpisodeCanvas({
        projectId,
        episodeId,
        durationTarget: board.durationTarget,
        setId: board.activeSetId ?? null,
      });
      setToast(
        `已送入画布：${stats.segments} 段 · ${stats.assets} 张资产${
          stats.missing ? ` · ${stats.missing} 个资产缺图` : ''
        }`,
      );
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const selectSegment = (id: string): void => {
    if (id === activeId) return;
    if (dirty && pendingSeg !== id) {
      setPendingSeg(id);
      return;
    }
    setPendingSeg(null);
    setActiveId(id);
  };

  const handleBack = (): void => {
    if (dirty && !backConfirm) {
      setBackConfirm(true);
      setToast('有未保存修改，再点一次返回');
      return;
    }
    onBack();
  };

  return (
    <div className="view view--fill">
      <header className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">镜 · 分镜</div>
          <h2>
            第 {board?.episodeSeq ?? '—'} 集 · {board?.episodeTitle ?? '—'}
          </h2>
        </div>
        <div className="view__actions">
          <span className="tag tag--muted">{sourceState?.label ?? (splitEngine === 'novel' ? '小说引擎' : '剧本引擎')}</span>
          <span className="shotcount">
            {board
              ? `${board.segments.length} 段 · ${totalShots} 镜${board.pending.length > 0 ? ` · ${board.pending.length} 段待生成` : ''}`
              : '—'}
          </span>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={busy || !board || board.segments.length === 0 || dirty}
            onClick={() => void exportMarkdown()}
          >
            导出 Markdown
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || dirty || sourceState?.ready !== true}
            title={
              sourceState && !sourceState.ready
                ? sourceState.reason ?? '先补原文再自动拆分'
                : sourceState === null
                  ? '读取原文…'
                  : dirty
                    ? '先保存本段'
                    : '按当前引擎自动拆段'
            }
            onClick={() => setSplitOpen(true)}
          >
            自动拆分
          </button>
          <button type="button" className="btn" disabled={busy || dirty} onClick={() => void addSegment()}>
            新增段落
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || dirty || !board || board.segments.length === 0}
            title={dirty ? '先保存本段' : '按一段一个视频节点铺进本集画布'}
            onClick={() => void seedCanvas()}
          >
            送入画布
          </button>
          <button type="button" className="btn btn--ghost" onClick={handleBack}>
            {backConfirm && dirty ? '放弃并返回' : '← 返回'}
          </button>
        </div>
      </header>

      {board && (visibleDurations.length > 0 || board.segmentSets.length > 0) && (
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
                    disabled={busy || (dirty && !active)}
                    title={`${set.durationTarget} 秒版：${set.segmentCount} 段${
                      set.videoCount ? ` · ${set.videoCount} 条视频` : ''
                    }`}
                    onClick={() => switchDuration(set.durationTarget)}
                  >
                    {set.durationTarget} 秒 · {set.segmentCount} 段
                  </button>
                );
              })}
            </div>
          )}
          {board.segmentSets.length > 0 && (
            <div className="setbar" role="tablist" aria-label="分镜套">
              {board.segmentSets.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === board.activeSetId}
                  className={`setchip${item.id === board.activeSetId ? ' setchip--active' : ''}`}
                  disabled={busy}
                  title={`${item.label}：${item.segmentCount} 段 · ${item.videoCount} 条视频`}
                  onClick={() => switchSet(item.id)}
                >
                  <span className="setchip__name">{item.label}</span>
                  <span className="setchip__meta">{item.segmentCount} 段</span>
                </button>
              ))}
              {board.segmentSets.length > 1 && (
                <button
                  type="button"
                  className={`setdrop${confirmDropSet ? ' setdrop--warn' : ''}`}
                  disabled={busy}
                  onClick={() => void dropSet()}
                >
                  {confirmDropSet ? '确认删除这一套' : '删除这一套'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {sourceState && !sourceState.ready && (
        <div className="alert alert--warn">
          <strong>{sourceState.label}还不能拆</strong>
          <span>{sourceState.reason ?? '先补齐这一集的原文，再自动拆分。'}</span>
          {splitEngine === 'classic' && (
            <button type="button" className="btn btn--small" onClick={onOpenScript}>
              去「文」转剧本
            </button>
          )}
        </div>
      )}

      {!board ? (
        <div className="placeholder">读取分镜…</div>
      ) : board.segments.length === 0 ? (
        <div className="empty">
          <div className="empty__title">
            {visibleDurations.length > 0 ? `${board.durationTarget} 秒这一档还没有段落` : '这一集还没有分镜'}
          </div>
          <p className="empty__text">一个段落 = 一次视频生成单元，段长在自动拆分时选择。</p>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || sourceState?.ready !== true}
            title={sourceState && !sourceState.ready ? sourceState.reason ?? '先补原文' : undefined}
            onClick={() => setSplitOpen(true)}
          >
            按当前引擎自动拆分
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void addSegment()}>
            手写一段
          </button>
        </div>
      ) : (
        <div className="shots">
          <aside className="seglist">
            {board.segments.map((segment) => (
              <SegmentItem
                key={segment.id}
                segment={segment}
                active={segment.id === activeId}
                onClick={() => selectSegment(segment.id)}
              />
            ))}
            {board.pending.map((item) => (
              <div className="segitem segitem--pending" key={`pending_${item.sourceIndex}`}>
                <span className="segitem__head">
                  <span className="segitem__seq">{String(item.sourceIndex).padStart(2, '0')}</span>
                  <span className="segitem__title">{item.preview || `第 ${item.sourceIndex} 段`}</span>
                </span>
                <span className="segitem__meta">
                  <span className="segitem__bad">待生成</span>
                  {item.reason && <ReasonTip text={item.reason} />}
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={busy}
                    onClick={() => void regeneratePending(item)}
                  >
                    重新生成
                  </button>
                </span>
              </div>
            ))}
          </aside>

          <section className="shots__editor">
            {!detail || !draft ? (
              <div className="placeholder">读取段落…</div>
            ) : (
              <>
                <div className="shots__meta">
                  <input
                    className="segtitle"
                    value={draft.title}
                    data-field="title"
                    onChange={(event) => {
                      setDraft({ ...draft, title: event.target.value });
                      setDirty(true);
                    }}
                  />

                  <span className="seglen">{draft.durationTarget} 秒</span>

                  <button
                    type="button"
                    className={`btn btn--small${confirmDelete ? ' btn--danger' : ' btn--ghost'}`}
                    disabled={busy}
                    onClick={() => void removeSegment()}
                  >
                    {confirmDelete ? '确认删除' : '删除段落'}
                  </button>
                  {confirmDelete && (
                    <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(false)}>
                      取消
                    </button>
                  )}
                </div>

                {detail.provenance && (
                  <details className="splitfacts__review">
                    <summary>本段原文依据 · {detail.provenance.locations.join(' → ')}</summary>
                    <section className="splitfacts">
                      <p>出场对象：{detail.provenance.entities.join('、') || '按原文'}</p>
                      <blockquote>{detail.provenance.sourceText}</blockquote>
                      <SplitPriorContextView context={detail.provenance.priorContext} usedIds={detail.provenance.priorContext?.facts.map(fact => fact.id) ?? []} />
                      {detail.provenance.sourceIssue && <p className="notice notice--error">{detail.provenance.sourceIssue}</p>}
                    </section>
                  </details>
                )}

                {!isDefaultModes(detail) && (
                  <div className="shots__modes">模式 {modeSummary(detail)}</div>
                )}

                {detail.missingAssets.length > 0 && (
                  <div className="shots__missing">
                    缺资产：{detail.missingAssets.join('、')}
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={busy}
                      onClick={() => {
                        setSplitOpen(false);
                        onOpenAssets();
                      }}
                    >
                      去图里补建
                    </button>
                  </div>
                )}

                <div className="shots__carry">
                  <label className="formrow">
                    <span>承上</span>
                    <textarea
                      rows={2}
                      value={draft.carryIn}
                      data-field="carryIn"
                      placeholder="上一段结束时的可见状态或声音"
                      onChange={(event) => {
                        setDraft({ ...draft, carryIn: event.target.value });
                        setDirty(true);
                      }}
                    />
                  </label>
                  <label className="formrow">
                    <span>衔接下一段</span>
                    <textarea
                      rows={2}
                      value={draft.carryOut}
                      data-field="carryOut"
                      placeholder="下一段从什么状态接上"
                      onChange={(event) => {
                        setDraft({ ...draft, carryOut: event.target.value });
                        setDirty(true);
                      }}
                    />
                  </label>
                </div>

                {(draft.combat || draft.combatBible) && (
                  <details className="shots__bible" open={Boolean(draft.combatBible)}>
                    <summary>武戏设定</summary>
                    <textarea
                      rows={5}
                      value={draft.combatBible}
                      data-field="combatBible"
                      placeholder="能量锁定：……&#10;技能：……&#10;全局：……"
                      onChange={(event) => {
                        setDraft({ ...draft, combatBible: event.target.value });
                        setDirty(true);
                      }}
                    />
                  </details>
                )}

                {/* H3 要的两条音轨：整段的环境底噪，和角色听不到的画外配乐 */}
                <details className="shots__bible" open={Boolean(draft.soundscape)}>
                  <summary>整段音景</summary>
                  <textarea
                    rows={3}
                    value={draft.soundscape}
                    data-field="soundscape"
                    placeholder="Rain taps steadily on wet concrete while a low wind moves through the alley."
                    onChange={(event) => {
                      setDraft({ ...draft, soundscape: event.target.value });
                      setDirty(true);
                    }}
                  />
                </details>

                <details className="shots__bible" open={Boolean(draft.music)}>
                  <summary>画外配乐</summary>
                  <textarea
                    rows={2}
                    value={draft.music}
                    data-field="music"
                    placeholder="N/A"
                    onChange={(event) => {
                      setDraft({ ...draft, music: event.target.value });
                      setDirty(true);
                    }}
                  />
                </details>

                <div className={`validate${valid ? ' validate--ok' : ' validate--warn'}`}>
                  <span className="validate__main">
                    {draft.shots.length}/{expected} 镜 · {sumOk ? `${seconds(totalMs)} 秒` : `${seconds(totalMs)} / ${draft.durationTarget} 秒`}
                  </span>
                  <span className="validate__detail">
                    {valid
                      ? '校验通过'
                      : !countOk && !sumOk
                        ? `镜数不对、总时长差 ${seconds(Math.abs(targetMs - totalMs))} 秒`
                        : !countOk
                          ? draft.shots.length < expected
                            ? `少 ${expected - draft.shots.length} 镜`
                            : `多 ${draft.shots.length - expected} 镜`
                          : `总时长差 ${seconds(Math.abs(targetMs - totalMs))} 秒`}
                  </span>
                  <div className="validate__actions">
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={!dirty || busy}
                      onClick={() => {
                        setDraft(detail ? toDraft(detail) : draft);
                        setDirty(false);
                      }}
                    >
                      撤销
                    </button>
                    <button
                      type="button"
                      className="btn btn--small btn--primary"
                      disabled={!dirty || busy}
                      onClick={() => void save()}
                    >
                      {busy ? '保存中…' : '保存本段'}
                    </button>
                  </div>
                </div>

                <div className="shotlist">
                  {draft.shots.map((shot, index) => (
                    <article className="shotcard" key={shot.key} data-shot={shot.key}>
                      <header className="shotcard__head">
                        <span className="shotcard__seq">{String(index + 1).padStart(2, '0')}</span>
                        <button
                          type="button"
                          className="btn btn--small btn--ghost shotcard__del"
                          aria-label={`删除第 ${index + 1} 镜`}
                          onClick={() => {
                            setDraft({ ...draft, shots: draft.shots.filter((item) => item.key !== shot.key) });
                            setDirty(true);
                          }}
                        >
                          删除
                        </button>
                      </header>

                      <div className="shotcard__line shotcard__line--primary">
                        <label className="shotfield shotfield--dur">
                          <span>时长</span>
                          <select
                            value={shot.durationMs}
                            data-field="duration"
                            onChange={(event) => patchShot(shot.key, { durationMs: Number(event.target.value) })}
                          >
                            {DURATIONS.map((value) => (
                              <option key={value} value={value}>
                                {seconds(value)} 秒
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="shotfield">
                          <span>景别</span>
                          <input
                            value={shot.shotSize}
                            data-field="shotSize"
                            placeholder="中景"
                            onChange={(event) => patchShot(shot.key, { shotSize: event.target.value })}
                          />
                        </label>

                        <label className="shotfield shotfield--grow">
                          <span>机位 / 运动</span>
                          <input
                            value={shot.camera}
                            data-field="camera"
                            placeholder="固定 / 缓推 / 跟拍"
                            onChange={(event) => patchShot(shot.key, { camera: event.target.value })}
                          />
                        </label>
                      </div>

                      <div className="shotcard__line">
                        <label className="shotfield">
                          <span>光线</span>
                          <input
                            value={shot.lighting}
                            data-field="lighting"
                            placeholder="窗侧柔光 / 顶部冷光"
                            onChange={(event) => patchShot(shot.key, { lighting: event.target.value })}
                          />
                        </label>
                        <label className="shotfield">
                          <span>情绪</span>
                          <input
                            value={shot.mood}
                            data-field="mood"
                            placeholder="克制、警觉 / 轻松"
                            onChange={(event) => patchShot(shot.key, { mood: event.target.value })}
                          />
                        </label>
                      </div>

                      <label className="shotfield shotfield--block">
                        <span>画面与动作</span>
                        <textarea
                          rows={2}
                          value={shot.action}
                          data-field="action"
                          placeholder="这一镜里发生什么"
                          onChange={(event) => patchShot(shot.key, { action: event.target.value })}
                        />
                      </label>

                      <div className="shotcard__line">
                        <label className="shotfield">
                          <span>对白</span>
                          <input
                            value={shot.dialogue}
                            data-field="dialogue"
                            placeholder="没有就留空"
                            onChange={(event) => patchShot(shot.key, { dialogue: event.target.value })}
                          />
                        </label>
                        <label className="shotfield">
                          <span>音效</span>
                          <input
                            value={shot.sfx}
                            data-field="sfx"
                            placeholder="雨声 / 脚步"
                            onChange={(event) => patchShot(shot.key, { sfx: event.target.value })}
                          />
                        </label>
                      </div>

                      <div className="shotcard__assets">
                        {shot.assets.length === 0 ? (
                          <span className="assetchip assetchip--empty">未绑定资产</span>
                        ) : (
                          shot.assets.map((asset) => (
                            <span
                              className={`assetchip${asset.stale ? ' assetchip--stale' : ''}`}
                              key={`${asset.versionId}:${asset.role}`}
                            >
                              {asset.assetName} · {asset.versionLabel}
                            </span>
                          ))
                        )}
                        <button
                          type="button"
                          className="btn btn--small"
                          disabled={dirty || !shot.id}
                          title={dirty ? '先保存本段' : shot.id ? '绑定资产' : '先保存本段'}
                          onClick={() => {
                            const target = detail.shots.find((item) => item.id === shot.id);
                            if (target) setBindingShot(target);
                          }}
                        >
                          绑定资产
                        </button>
                      </div>

                      {shot.provenance ? (
                        <details className="shotcard__source">
                          <summary>
                            <span className="shotcard__sourcelabel">依据</span>
                            <span className="shotcard__sourcebrief">{shotSourceBrief(shot.provenance)}</span>
                          </summary>
                          <div className="shotcard__sourcebody">
                            <p>
                              <span>场景</span>
                              {shot.provenance.scene ?? '地点待确定'}
                              {shot.provenance.sceneId && <code>{shot.provenance.sceneId}</code>}
                            </p>
                            <p>
                              <span>人物</span>
                              {shot.provenance.entities.join('、') || '—'}
                              {shot.provenance.entityIds.length > 0 && <code>{shot.provenance.entityIds.join(', ')}</code>}
                            </p>
                            <p>
                              <span>事件</span>
                              {shot.provenance.beats.map((beat) => beat.event).filter(Boolean).join('；') || '—'}
                              {shot.provenance.beatIds.length > 0 && <code>{shot.provenance.beatIds.join(', ')}</code>}
                            </p>
                            {shot.provenance.sourceText && <blockquote>{shot.provenance.sourceText}</blockquote>}
                            {shot.provenance.sourceSpanIds.length > 0 && (
                              <p>
                                <span>原文编号</span>
                                <code>{shot.provenance.sourceSpanIds.join(', ')}</code>
                              </p>
                            )}
                          </div>
                        </details>
                      ) : (
                        <p className="shotcard__sourceempty">无来源记录（手工新增镜头）</p>
                      )}
                    </article>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn btn--block"
                  onClick={() => {
                    setDraft({ ...draft, shots: [...draft.shots, emptyShot()] });
                    setDirty(true);
                  }}
                >
                  + 添加镜头
                </button>
              </>
            )}
          </section>
        </div>
      )}

      {bindingShot && (
        <AssetBindDialog
          projectId={projectId}
          shot={bindingShot}
          onClose={() => setBindingShot(null)}
          onSaved={(next) => {
            applyDetail(next);
            setBindingShot(null);
            setToast('资产已绑定');
          }}
        />
      )}

      {splitOpen && (
        <SplitDialog
          episodeId={episodeId}
          engine={splitEngine}
          defaultDuration={board?.durationTarget ?? 30}
          onClose={() => setSplitOpen(false)}
          onBackground={() => {
            setSplitOpen(false);
            setToast('已转入后台，生成完成后自动存入分镜；去「任务」点「实时进度」看每段过程');
          }}
          onOpenSettings={() => {
            setSplitOpen(false);
            onOpenSettings();
          }}
          onOpenScript={() => {
            setSplitOpen(false);
            onOpenScript();
          }}
          onApplied={(result) => {
            setSplitOpen(false);
            setToast(
              `${result.deleted > 0 ? '已覆盖' : '已存为'}${result.setLabel}（${result.durationTarget} 秒档）：${
                result.created
              } 段${result.deleted > 0 ? `，删掉旧段 ${result.deleted} 段` : ''}${
                result.deletedVideos > 0 ? `、视频 ${result.deletedVideos} 条` : ''
              }${result.check.matched.length > 0 ? `，资产名归并 ${result.check.matched.length} 项` : ''}`,
            );
            // 写进哪一套就打开哪一套，别让用户自己再找一次
            void loadBoard('', result.durationTarget, result.setId).catch(fail);
            onChanged();
          }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SegmentItem({
  segment,
  active,
  onClick,
}: {
  segment: SegmentSummary;
  active: boolean;
  onClick: () => void;
}): JSX.Element {
  const badge = segment.isValid ? `${segment.shotCount}/${segment.expectedShots}` : `${segment.shotCount}/${segment.expectedShots} 待修`;
  return (
    <button
      type="button"
      className={`segitem${active ? ' segitem--active' : ''}`}
      onClick={onClick}
    >
      <span className="segitem__head">
        <span className="segitem__seq">{String(segment.seq).padStart(2, '0')}</span>
        <span className="segitem__title">{segment.title}</span>
        {segment.stale && <span className="segitem__tag segitem__tag--warn">分镜已改</span>}
      </span>
      <span className="segitem__meta">
        <span className={segment.isValid ? 'segitem__ok' : 'segitem__bad'}>{badge}</span>
        <span>{segment.durationTarget} 秒</span>
        {segment.assetCount > 0 && <span>{segment.assetCount} 资产</span>}
        {segment.missingAssets.length > 0 && (
          <span className="segitem__tag segitem__tag--danger">缺 {segment.missingAssets.length}</span>
        )}
      </span>
    </button>
  );
}

/** 待生成项的失败原因：列表里单行省略，悬停或键盘聚焦时在右侧给全文 */
function ReasonTip({ text }: { text: string }): JSX.Element {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const show = (anchor: HTMLElement): void => {
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 32);
    setPos({
      left: Math.max(8, Math.min(rect.right + 8, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(rect.top, window.innerHeight - 260)),
    });
  };
  return (
    <>
      <span
        className="segitem__reason"
        tabIndex={0}
        onMouseEnter={(event) => show(event.currentTarget)}
        onFocus={(event) => show(event.currentTarget)}
        onMouseLeave={() => setPos(null)}
        onBlur={() => setPos(null)}
      >
        {text}
      </span>
      {pos &&
        createPortal(
          <div className="reasoncard" role="tooltip" style={{ left: pos.left, top: pos.top }}>
            {text}
          </div>,
          document.body,
        )}
    </>
  );
}
