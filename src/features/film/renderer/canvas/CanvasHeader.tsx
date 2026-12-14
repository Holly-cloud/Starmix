import type { JSX } from 'react';
import type { CanvasBoard, CanvasReferencePreview } from '../../../../platform/contract';

export function CanvasHeader({
  board,
  counts,
  running,
  busy,
  batchLoading,
  batchPreview,
  visibleDurations,
  cancel,
  generateAll,
  load,
  onBack,
  switchDuration,
  switchSet,
}: {
  board: CanvasBoard | null;
  counts: { segments: number; done: number; stale: number; minutes: number };
  running: boolean;
  busy: boolean;
  batchLoading: boolean;
  batchPreview: CanvasReferencePreview[] | null;
  visibleDurations: CanvasBoard['durationSets'];
  cancel: () => void;
  generateAll: () => Promise<void>;
  load: (prefer?: string, wanted?: number | null, wantedSet?: string | null) => Promise<void>;
  onBack: () => void;
  switchDuration: (next: number) => void;
  switchSet: (next: string) => void;
}): JSX.Element {
  return (
    <>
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
    </>
  );
}
