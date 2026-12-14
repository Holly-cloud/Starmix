import { usedPriorFactIds } from '../main/source/prior-context-read.mjs';
import { SplitPriorContextView } from './SplitPriorContext';
import { DIALOGUE_CHARS_PER_SECOND } from '../main/generate/split.mjs';
import type { JSX } from 'react';
import type { SplitFactPlan, SplitSnapshotView, SplitStoryScene } from '../../../platform/contract';

const TYPE_LABEL = { character: '角色', scene: '场景', prop: '道具' };
const BEAT_LABEL = { action: '当前动作', dialogue: '对白', inner: '内心活动', memory: '回忆', background: '背景说明' };
const STATUS_LABEL = { source: '原文依据', inherited: '继承前文', unknown: '待确定', user: '用户指定' };

export function SplitFactEditor({ snapshot, onChange }: {
  snapshot: SplitSnapshotView;
  onChange?: (facts: SplitFactPlan) => void;
}): JSX.Element {
  const facts = snapshot.facts;
  const readOnly = !onChange;
  const updateScene = (id: string, patch: Partial<SplitStoryScene>): void => {
    const scene = facts.scenes.find((item) => item.id === id)!;
    const inheritedFrom = { ...scene.inheritedFrom };
    for (const field of ['location', 'time'] as const) if (field in patch) delete inheritedFrom[field];
    const next = { ...facts, scenes: facts.scenes.map((item) => item.id === id ? { ...item, ...patch, ...(scene.inheritedFrom ? { inheritedFrom } : {}), status: 'user' as const } : item) };
    if ('location' in patch && scene.entityId) {
      next.entities = facts.entities.map((entity) => entity.id === scene.entityId ? {
        ...entity, priorFactIds: undefined, userEdited: true, ...(patch.location ? { name: patch.location, userEdited: true } : {}),
        assetId: patch.location ? snapshot.assets.find((asset) => asset.type === 'scene' && asset.versionId && asset.name === patch.location)?.id ?? null : null,
      } : entity);
      next.blocks = facts.blocks.map((block) => {
        if (!block.sceneIds.includes(id)) return block;
        const needsEntity = next.scenes.some((item) => block.sceneIds.includes(item.id) && item.location && item.entityId === scene.entityId);
        return { ...block, entityIds: needsEntity ? [...new Set([...block.entityIds, scene.entityId!])] : block.entityIds.filter((entityId) => entityId !== scene.entityId) };
      });
    }
    onChange?.(next);
  };
  const quote = (ids: string[]): string => snapshot.spans.filter((span) => ids.includes(span.id)).map((span) => span.text.trim()).join('\n');
  const missing = facts.entities.filter((entity) => !entity.assetId);
  return (
    <section className="splitfacts" aria-label="剧情规划与原文依据">
      <div className="splitfacts__heading">
        <div><strong>{readOnly ? '本次使用的剧情规划' : '生成前核对剧情规划'}</strong><p>来源：{snapshot.source === 'screenplay' ? '剧本稿' : '小说原文'} · {snapshot.skillLabel} · {snapshot.modelLabel}</p></div>
        <span className="splitfacts__tag">{facts.scenes.length} 场 · {snapshot.blocks.length} 段</span>
      </div>
      <p className="splitfacts__hint">先核对在哪里、谁出场、发生什么。资产只提供视觉参考，缺少资产时仍按原文拍摄。未交代的地点可以留空。</p>
      {snapshot.grouping && <section className="splitfacts__grouping" aria-label="按场景与事件分段">
        <strong>{snapshot.grouping.sceneCount} 个连续场景 · {snapshot.grouping.eventCount} 个完整事件 → {snapshot.grouping.actualCount} 段</strong>
        <p>当前预览按 {snapshot.grouping.actualCount} 段生成{snapshot.grouping.requestedCount === null ? '' : `（期望 ${snapshot.grouping.requestedCount} 段）`}。每段保持同一连续场景，边界落在完整事件之间。</p>
        <p>对白按每秒{DIALOGUE_CHARS_PER_SECOND}字、单个事件按约2–3秒作初步负荷估计，供核对分段使用；不代表成片的精确时长。事件过载时请调整期望段数、段长或分集。</p>
        {snapshot.grouping.warnings.map((warning, index) => <p className="splitfacts__notice" key={index}>{warning}</p>)}
      </section>}
      <SplitPriorContextView context={snapshot.priorContext} usedIds={usedPriorFactIds(facts)} />
      <h3>场景与时间</h3>
      <div className="splitfacts__scenes">
        {facts.scenes.map((scene, index) => (
          <div className="splitfacts__scene" key={scene.id}>
            <div className="splitfacts__label">场景 {index + 1}<span className="splitfacts__tag">{STATUS_LABEL[scene.status]}</span></div>
            <div className="splitfacts__fields">
              <label>地点<input aria-label={`场景 ${index + 1} 地点`} disabled={readOnly} value={scene.location ?? ''} placeholder="原文未交代则留空" onChange={(event) => updateScene(scene.id, { location: event.target.value || null })} /></label>
              <label>时间<input aria-label={`场景 ${index + 1} 时间`} disabled={readOnly} value={scene.time ?? ''} placeholder="原文未交代则留空" onChange={(event) => updateScene(scene.id, { time: event.target.value || null })} /></label>
            </div>
            <details><summary>查看场景原文依据</summary><blockquote>{quote(scene.sourceSpanIds)}</blockquote></details>
          </div>
        ))}
      </div>
      <h3>出场对象与资产参考</h3>
      <div className="splitfacts__entities">
        {facts.entities.map((entity) => {
          const selected = snapshot.assets.find((asset) => asset.id === entity.assetId);
          return <div className="splitfacts__entity" key={entity.id}>
            <span className="splitfacts__tag">{TYPE_LABEL[entity.type]}</span>
            <label>原文称呼<input disabled={readOnly || entity.type === 'scene'} aria-label={`${entity.name} 原文称呼`} value={entity.name} onChange={(event) => onChange?.({ ...facts, entities: facts.entities.map((item) => item.id === entity.id ? { ...item, name: event.target.value, userEdited: true } : item) })} /></label>
            <label>视觉参考<select disabled={readOnly} aria-label={`${entity.name} 视觉参考`} value={entity.assetId ?? ''} onChange={(event) => onChange?.({ ...facts, entities: facts.entities.map((item) => item.id === entity.id ? { ...item, assetId: event.target.value || null } : item) })}>
              <option value="">未绑定 · 按原文出场</option>
              {snapshot.assets.filter((asset) => asset.type === entity.type && asset.versionId).map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select></label>
            <details className="splitfacts__entity-evidence"><summary>依据与别名{selected ? ' · 已固定造型版本' : ' · 缺少参考'}</summary>
              <blockquote>{quote(entity.sourceSpanIds)}</blockquote>
              <label>已核对的别名<input disabled={readOnly} value={entity.aliases.join('、')} placeholder="没有则留空，不凭相似名字合并" onChange={(event) => onChange?.({ ...facts, entities: facts.entities.map((item) => item.id === entity.id ? { ...item, aliases: event.target.value.split(/[、,，]/).map((name) => name.trim()).filter(Boolean), userEdited: true } : item) })} /></label>
              {selected && <p>{selected.description}</p>}
            </details>
          </div>;
        })}
      </div>
      {missing.length > 0 && <p className="splitfacts__notice">缺少参考：{missing.map((entity) => entity.name).join('、')}。可以继续规划，生成时不会用其他人物或地点顶替。</p>}
      <h3>逐段事件与承接</h3>
      {snapshot.blocks.map((block) => {
        const entry = facts.blocks.find((item) => item.index === block.index)!;
        if (!entry) return <p key={block.index} className="notice notice--error">第 {block.index} 段缺少规划，请重新分析。</p>;
        const update = (patch: Partial<typeof entry>): void => onChange?.({ ...facts, blocks: facts.blocks.map((item) => item.index === entry.index ? { ...item, ...patch, userEdited: true } : item) });
        const toggle = (values: string[], id: string): string[] => values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
        return <details className="splitfacts__block" key={block.index} open={block.index === 1 ? true : undefined}>
          <summary>第 {block.index} 段 · {entry.sceneIds.map((id) => facts.scenes.find((scene) => scene.id === id)?.location ?? '地点待确定').join(' → ')}<span>{entry.events[0] ?? block.preview}</span></summary>
          <p>{block.beatIds?.length ?? entry.events.length} 个事件 · 负荷初估 {Math.ceil(block.estimateMs / 1000)} 秒{block.dialogueChars ? ` · 对白约 ${block.dialogueChars} 字` : ''}</p>
          <blockquote>{quote(block.sourceSpanIds ?? [])}</blockquote>
          {facts.beats && <details><summary>完整事件及叙事类型</summary><ol>{facts.beats.filter(beat => entry.beatIds?.includes(beat.id)).map(beat => <li key={beat.id}><strong>{BEAT_LABEL[beat.kind]}</strong> · {beat.event}<blockquote>{quote(beat.sourceSpanIds)}</blockquote></li>)}</ol></details>}
          <div className="splitfacts__choices" aria-label={`第 ${block.index} 段场景`}>
            {facts.scenes.map((scene, index) => <label key={scene.id}><input type="checkbox" disabled={readOnly || Boolean(facts.beats)} checked={entry.sceneIds.includes(scene.id)} onChange={() => update({ sceneIds: toggle(entry.sceneIds, scene.id) })} />场景 {index + 1}：{scene.location ?? '待确定'}</label>)}
          </div>
          <div className="splitfacts__choices" aria-label={`第 ${block.index} 段出场对象`}>
            {facts.entities.map((entity) => <label key={entity.id}><input type="checkbox" disabled={readOnly} checked={entry.entityIds.includes(entity.id)} onChange={() => update({ entityIds: toggle(entry.entityIds, entity.id) })} />{entity.name}</label>)}
          </div>
          <label>本段事件（每行一项，保持原文顺序）<textarea disabled={readOnly} rows={3} value={entry.events.join('\n')} onChange={(event) => update({ events: event.target.value.split('\n').filter((text) => text.trim()) })} /></label>
          <div className="splitfacts__fields">
            <label>起始状态<textarea disabled={readOnly} rows={2} value={entry.openingState ?? ''} onChange={(event) => update({ openingState: event.target.value || null })} /></label>
            <label>结束状态<textarea disabled={readOnly} rows={2} value={entry.closingState ?? ''} onChange={(event) => update({ closingState: event.target.value || null })} /></label>
          </div>
        </details>;
      })}
    </section>
  );
}
