import type { JSX } from 'react';
import type { SplitApplyResult, SplitJobDetail, SplitPreparation, SplitSnapshotView } from '../../../../platform/contract';
import { SplitFactEditor } from '../SplitFactEditor';

export function ReviewNotices({
  phase,
  appliedResult,
  appliedShots,
  aliasedNames,
  appliedCheck,
  jobDetail,
  preparation,
  setWriteMode,
  replaceMode,
  fullCoverage,
  nextSetSeq,
  writeHint,
  busy,
  snapshot,
}: {
  phase: 'plan' | 'run' | 'review';
  appliedResult: SplitApplyResult | null;
  appliedShots: number;
  aliasedNames: string[];
  appliedCheck: SplitApplyResult['check'] | null;
  jobDetail: SplitJobDetail | null;
  preparation: SplitPreparation | null;
  setWriteMode: (mode: 'new' | 'replace') => void;
  replaceMode: boolean;
  fullCoverage: boolean;
  nextSetSeq: number;
  writeHint: string;
  busy: boolean;
  snapshot: SplitSnapshotView | null;
}): JSX.Element {
  return (
    <>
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
    </>
  );
}
