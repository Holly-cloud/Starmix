import { useState } from 'react';
import type { JSX } from 'react';
import type { SplitSemanticReview, SplitSourceSpan, SplitPriorContext } from '../../../shared/contract';

const categories = { location: '地点', character: '人物', event: '事件', dialogue: '台词归属', continuity: '连续性', narrative: '叙事层次' };
const fields: Record<string, string> = { action: '画面', dialogue: '台词', sfx: '音效', prompt: '提示词', title: '标题', carryIn: '承上', carryOut: '衔接', combatBible: '武戏设定', soundscape: '音景', music: '配乐' };
const labels = { passed: '剧情审阅通过', blocked: '剧情存在冲突', uncertain: '剧情有待核对', error: '剧情审阅未完成', accepted: '已人工核对待定项' };

export function SplitReview({ review, sources = [], priorContext, stale = false, busy = false, disabled = false, onRetry, onAccept }: {
  review?: SplitSemanticReview | null; sources?: SplitSourceSpan[]; priorContext?: SplitPriorContext; stale?: boolean; busy?: boolean; disabled?: boolean;
  onRetry?: () => void; onAccept?: (reviewId: string, note: string) => Promise<void>;
}): JSX.Element {
  const evidence = (id: string): { label: string; text: string } => {
    const fact = priorContext?.facts.find(item => item.spans.some(span => span.id === id));
    return { label: fact ? `第${fact.episodeSeq}集「${fact.episodeTitle}」· ${fact.source === 'screenplay' ? '剧本稿' : '小说原文'}` : id,
      text: (sources.find(span => span.id === id) ?? fact?.spans.find(span => span.id === id))?.text ?? '本次界面未载入这条原文，请重新打开查看' };
  };
  const [note, setNote] = useState('');
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const accept = async (): Promise<void> => {
    if (!review || !onAccept) return;
    setAcceptError(null);
    try { await onAccept(review.id, note); setNote(''); }
    catch (cause) { setAcceptError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <section className={`splitreview splitreview--${stale ? 'stale' : review?.status ?? 'error'}`} aria-label="独立剧情审阅">
    <div className="splitreview__head"><strong>{stale ? '内容已修改，需要重新审阅' : review ? labels[review.status] : '尚未完成独立剧情审阅'}</strong>
      {onRetry && <button type="button" className="btn btn--small" disabled={disabled || busy} onClick={onRetry}>{busy ? '审阅中…' : '只重审剧情'}</button>}
    </div>
    {disabled && <p>请先保存编辑内容，并处理原文或来源问题，再审阅当前分镜。</p>}
    {review && <>
      <p>{review.summary}</p>
      <small>{review.modelLabel} · {new Date(review.createdAt).toLocaleString()} · {review.version}{stale ? ' · 以下为旧版结论' : ''}</small>
      <details open={review.findings.length > 0}><summary>查看六项核对与原文依据</summary>
        <ul>{review.checks.map(check => <li key={check.category}>{categories[check.category]}：{check.result === 'pass' ? '通过' : check.result === 'fail' ? '有冲突' : review.status === 'accepted' ? '待定项已人工确认' : '待核对'} · {check.detail}</li>)}</ul>
        {review.findings.map(finding => <article className="splitreview__finding" key={finding.id}>
          <strong>{finding.severity === 'block' ? '需修正' : finding.severity === 'uncertain' ? review.status === 'accepted' ? '已人工核对' : '待核对' : '提示'} · {categories[finding.category]} · {finding.shotSeq ? `第 ${finding.shotSeq} 镜` : '段级'}{finding.field ? ` / ${fields[finding.field]}` : ''}</strong>
          <p>{finding.message}</p>
          {finding.actual && <p>镜头文字：{finding.actual}</p>}
          <p>应有事实：{finding.expected}</p>
          {finding.sourceSpanIds.map(id => { const quote = evidence(id); return <blockquote key={id}><small>{quote.label}</small><br />{quote.text}</blockquote>; })}
          <p>建议：{finding.suggestion}</p>
        </article>)}
      </details>
      {review.status === 'blocked' && <p>明确冲突需要修正或重新生成，不能人工跳过。</p>}
      {review.acceptanceNote && <p>人工核对说明：{review.acceptanceNote}</p>}
      {!stale && review.status === 'uncertain' && onAccept && <div className="splitreview__accept">
        <label>对照原文后的核对说明<textarea aria-label="原文核对说明" rows={2} value={note} maxLength={1000} disabled={disabled || busy} placeholder="请说明为什么保留当前表达（至少5字）" onChange={event => setNote(event.target.value)} /></label>
        <button type="button" className="btn btn--small" disabled={disabled || busy || note.trim().length < 5} onClick={() => void accept()}>已核对原文，接受待定项</button>
        {acceptError && <p role="alert">{acceptError}</p>}
      </div>}
    </>}
  </section>;
}
