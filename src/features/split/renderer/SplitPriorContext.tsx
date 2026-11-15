import type { JSX } from 'react';
import type { SplitPriorContext } from '../../../platform/contract';
export function SplitPriorContextView({ context, usedIds }: { context?: SplitPriorContext; usedIds: string[] }): JSX.Element | null {
  if (!context) return null;
  return <section className="splitfacts__prior" aria-label="前集承接依据">
    <h3>前集承接依据</h3>
    <p>{context.note}</p>
    {context.dependency && <p>来源方案：第{context.dependency.episodeSeq}集 · {context.dependency.setLabel}。{usedIds.length ? '已引用的前集内容或审核版本变化后，本次规划需要重新分析。' : '本次规划未引用这些候选，不构成前集依赖。'}</p>}
    {context.facts.map(fact => <details key={fact.id}>
      <summary>{fact.kind === 'location' ? '地点' : '时间'}：{fact.value} · {usedIds.includes(fact.id) ? '已用于本集' : '候选，未引用'}</summary>
      <p>原始依据：第{fact.episodeSeq}集「{fact.episodeTitle}」· {fact.source === 'screenplay' ? '剧本稿' : '小说原文'}</p>
      <blockquote>{fact.spans.map(span => span.text.trim()).join('\n')}</blockquote>
    </details>)}
  </section>;
}
