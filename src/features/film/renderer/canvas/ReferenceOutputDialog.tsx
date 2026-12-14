import type { JSX } from 'react';
import type { CanvasOutputView } from '../../../../platform/contract';
import { REFERENCE_ROLE_LABEL } from './ReferencePanel';
import { timeText } from './PreviewPanel';

const OUTPUT_ASSET_TYPE_LABEL: Record<string, string> = { character: '角色', scene: '场景', prop: '道具' };

export function ReferenceOutputDialog({
  referenceOutput,
  setReferenceOutput,
}: {
  referenceOutput: CanvasOutputView;
  setReferenceOutput: (output: CanvasOutputView | null) => void;
}): JSX.Element {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="本条成片使用的参考图">
      <div className="dialog dialog--wide">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">这条片子实际带入的资产</div>
            <h2 className="dialog__title">参考图 · {timeText(referenceOutput.createdAt)}</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => setReferenceOutput(null)}>
            关闭
          </button>
        </header>
        <div className="dialog__body">
          <p className="dialog__note">以下记录来自生成确认时保存的候选图选择，不会随资产主图变化而改写。</p>
          <div className="canvas__output-references">
            {referenceOutput.references.map((reference) => (
              <figure key={reference.id} className="canvas__output-reference">
                <div className="canvas__output-reference-art">
                  {reference.url ? <img src={reference.url} alt={`${reference.assetName}参考图`} /> : <span>文件缺失</span>}
                </div>
                <figcaption>
                  <strong>{reference.assetName}</strong>
                  <span>{OUTPUT_ASSET_TYPE_LABEL[reference.assetType] ?? reference.assetType} · {reference.versionLabel}</span>
                  <span>{REFERENCE_ROLE_LABEL[reference.role] ?? reference.role}{reference.stale ? ' · 文字已变' : ''}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
