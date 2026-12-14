import type { JSX, RefObject } from 'react';
import type { CanvasBoard, CanvasProgress, CanvasReferencePreview, CanvasSegmentView } from '../../../../platform/contract';
import { PERFORMANCE_LABEL } from '../../../storyboard/contract';
import { useCapsuleMorph } from '../../../../renderer/src/components/useCapsuleMorph';

const GEN_PHASE_LABEL: Record<CanvasProgress['phase'], string> = {
  submit: '排队提交',
  render: '生成中',
  download: '下载成片',
};

export function GenerationPanel({
  active,
  board,
  generatingThis,
  busy,
  running,
  referencesLoading,
  referencePreview,
  referenceError,
  progress,
  queue,
  genCapsule,
  actionsRef,
  genButtonRef,
  genCapsuleRef,
  generate,
  cancel,
  onOpenSettings,
}: {
  active: CanvasSegmentView;
  board: CanvasBoard;
  generatingThis: boolean;
  busy: boolean;
  running: boolean;
  referencesLoading: boolean;
  referencePreview: CanvasReferencePreview | null;
  referenceError: string | null;
  progress: CanvasProgress | null;
  queue: { done: number; total: number } | null;
  genCapsule: ReturnType<typeof useCapsuleMorph>;
  actionsRef: RefObject<HTMLDivElement | null>;
  genButtonRef: RefObject<HTMLButtonElement | null>;
  genCapsuleRef: RefObject<HTMLDivElement | null>;
  generate: () => void;
  cancel: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  return (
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

{queue && (
  <div className="canvas__queue">
    批量生成 {queue.done + (running ? 1 : 0)} / {queue.total}
  </div>
)}
    </>
  );
}
