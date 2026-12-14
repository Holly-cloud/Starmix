import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { AssetPromptDraft } from '../../../../platform/contract';
import { compileAssetPromptDraft } from '../main/prompt-core.mjs';

export function AssetPromptDraftDialog({ draft, onClose, onApply }: {
  draft: AssetPromptDraft; onClose: () => void; onApply: (prompt: string, fingerprint: string) => void;
}): JSX.Element {
  const [details, setDetails] = useState(draft.details);
  const [designs, setDesigns] = useState(draft.designs);
  const [selected, setSelected] = useState<string[]>([]);
  const accepted = designs.filter(item => selected.includes(item.id));
  const prompt = useMemo(() => compileAssetPromptDraft(details, accepted), [details, accepted]);
  return <div className="overlay overlay--drawer" role="presentation">
    <section className="dialog dialog--asset-prompt dialog--drawer" role="dialog" aria-modal="true" aria-label="资产视觉细节草稿">
      <div className="dialog__head"><h3 className="dialog__title">{draft.assetName} · 视觉细节草稿</h3></div>
      <div className="dialog__body">
        <p className="dialog__note">先核对依据，再编辑资产专属细节。新增美术建议需要逐项勾选；应用后仍需保存，才会用于生图。</p>
        <details className="assetprompt__sources"><summary>查看依据与同类资产对照 · {draft.episodeTitle ?? '手工资产'}</summary>
          {draft.evidence.map(item => <blockquote key={item.id}><strong>{item.label} · {item.id}</strong><p>{item.text}</p></blockquote>)}
          {draft.peers.length > 0 && <div><strong>同类资产（仅对照，不作为本资产事实）</strong>{draft.peers.map(peer => <p key={peer.id}>{peer.name} · {peer.label}：{peer.description}</p>)}</div>}
        </details>
        {draft.warnings.map((item, index) => <p className="warnline" key={index}>{item}</p>)}
        <div className="assetprompt__fields">
          {details.map((item, index) => <label className="formrow" key={item.id}>
            <span>{item.label} <small className="muted">依据：{item.evidenceIds.join('、')}</small></span>
            <textarea aria-label={`事实细节-${item.dimension}`} rows={3} maxLength={1800} value={item.description} onChange={e => setDetails(items => items.map((value, i) => i === index ? { ...value, description: e.target.value } : value))} />
          </label>)}
        </div>
        {designs.length > 0 && <div className="assetprompt__designs">
          <strong>可选美术补全 · 未勾选的内容不会进入提示词</strong>
          <p className="dialog__note">这些是设计建议，不是原文事实。不得借补全改变已有身份、物种、服装要求或空间结构。</p>
          {designs.map((item, index) => <div key={item.id} className="assetprompt__design formrow">
            <label className="checkline"><input type="checkbox" aria-label={`采用美术建议-${item.id}`} checked={selected.includes(item.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} />采用：{item.label}</label>
            <p className="muted">{item.reason}</p>
            <textarea aria-label={`美术建议-${item.dimension}`} rows={3} maxLength={1800} value={item.description} onChange={e => setDesigns(items => items.map((value, i) => i === index ? { ...value, description: e.target.value } : value))} />
          </div>)}
        </div>}
        {draft.unresolved.length > 0 && <div className="assetprompt__unresolved"><strong>仍需补充或确认</strong><ul>{draft.unresolved.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
        <label className="formrow"><span>待应用提示词 · 已选择 {accepted.length} 项美术建议</span><textarea aria-label="待应用资产提示词" readOnly rows={9} value={prompt} /></label>
      </div>
      <div className="dialog__foot">
        <button className="btn" type="button" onClick={onClose}>取消草稿</button>
        <button className="btn btn--primary" type="button" disabled={!details.some(item => item.description.trim()) || accepted.some(item => !item.description.trim())} onClick={() => onApply(prompt, draft.sourceFingerprint)}>应用到编辑框</button>
      </div>
    </section>
  </div>;
}
