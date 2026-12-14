import type { Dispatch, JSX, RefObject, SetStateAction } from 'react';
import type {
  SplitApplyResult,
  SplitBlock,
  SplitJobDetail,
  SplitLlmSelection,
  SplitPreparation,
} from '../../../../platform/contract';
import type { Row } from './ReviewList';

export function DialogFooter({
  phase,
  resumeJobId,
  jobDetail,
  preparation,
  appliedResult,
  writable,
  skipped,
  busy,
  canApply,
  fullCoverage,
  replaceMode,
  nextSetSeq,
  model,
  loading,
  aspectSaving,
  running,
  startRef,
  primaryActionLabel,
  onClose,
  onApplied,
  onBackground,
  apply,
  setPhase,
  setRows,
  setExpanded,
  analyze,
  dismissRun,
}: {
  phase: 'plan' | 'run' | 'review';
  resumeJobId: string | null;
  jobDetail: SplitJobDetail | null;
  preparation: SplitPreparation | null;
  appliedResult: SplitApplyResult | null;
  writable: Row[];
  skipped: number;
  busy: boolean;
  canApply: boolean;
  fullCoverage: boolean;
  replaceMode: boolean;
  nextSetSeq: number;
  model: { ready: boolean; label: string; name: string; selection: SplitLlmSelection | null };
  loading: boolean;
  aspectSaving: boolean;
  running: { jobId: string; blocks: SplitBlock[]; snapshotId: string; episodeSeq: number; planningSeconds: number | null } | null;
  startRef: RefObject<HTMLButtonElement | null>;
  primaryActionLabel: string;
  onClose: () => void;
  onApplied: (result: SplitApplyResult) => void;
  onBackground?: (jobId: string) => void;
  apply: () => Promise<void>;
  setPhase: (phase: 'plan' | 'run' | 'review') => void;
  setRows: Dispatch<SetStateAction<Row[]>>;
  setExpanded: Dispatch<SetStateAction<Record<string, boolean>>>;
  analyze: () => Promise<void>;
  dismissRun: (action: () => void) => void;
}): JSX.Element {
  return (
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
  );
}
