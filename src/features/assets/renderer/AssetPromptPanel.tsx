import type { JSX, RefObject } from 'react';
import type { AssetDetail, AssetImageView, AssetVersionView } from '../../../platform/contract';
import type { DetailPanel } from './AssetDetailPanel';

function shortHash(hash: string): string {
  const bare = hash.replace(/^sha256-/, '');
  return bare.length > 8 ? `sha256-${bare.slice(0, 8)}…` : hash;
}

export function AssetTextPanel({
  openPanel,
  version,
  dirty,
  toggleLock,
  removeVersion,
  labelDraft,
  setLabelDraft,
  descDraft,
  setDescDraft,
  descRef,
  promptDraft,
  setPromptDraft,
  promptRef,
  allowDesignDetails,
  setAllowDesignDetails,
  assetBusy,
  styleDirty,
  regeneratePrompt,
  busy,
  saveVersion,
  setPromptSourceFingerprint,
  setError,
}: {
  openPanel: DetailPanel | null;
  version: AssetVersionView | null;
  dirty: boolean;
  toggleLock: () => Promise<void>;
  removeVersion: () => Promise<void>;
  labelDraft: string;
  setLabelDraft: (label: string) => void;
  descDraft: string;
  setDescDraft: (desc: string) => void;
  descRef: RefObject<HTMLTextAreaElement | null>;
  promptDraft: string;
  setPromptDraft: (prompt: string) => void;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  allowDesignDetails: boolean;
  setAllowDesignDetails: (allow: boolean) => void;
  assetBusy: boolean;
  styleDirty: boolean;
  regeneratePrompt: () => Promise<void>;
  busy: string | null;
  saveVersion: () => Promise<void>;
  setPromptSourceFingerprint: (fingerprint: string | null) => void;
  setError: (error: string | null) => void;
}): JSX.Element {
  return (
    <section className={`assetpanel${openPanel === 'text' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
      <div className="assetpanel__head">
        <span className="assetpanel__title">造型与文字</span>
        <span className="assetpanel__meta">
          {version?.label ?? '—'}
          {dirty && <em className="assetpanel__dirty">有未保存的改动</em>}
        </span>
      </div>
      <div className="assetpanel__body">
        {version && (
          <div className="assetedit">
            <div className="formrow assetedit__name">
              <div className="formrow__lab">
                <span>造型名</span>
                <span className="assetedit__nameacts">
                  <label className="checkline" title="改描述不重画图">
                    <input type="checkbox" checked={version.isLocked} onChange={() => void toggleLock()} />
                    锁定
                  </label>
                  <button type="button" className="btn btn--ghost btn--small" title="删除此造型" onClick={() => void removeVersion()}>
                    删
                  </button>
                </span>
              </div>
              <input value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} />
            </div>

            <label className="formrow">
              <span className="formrow__lab"><span>描述</span><span className="formrow__count">{descDraft.length} 字</span></span>
              <textarea ref={descRef} className="assetedit__desc" aria-label="资产描述" value={descDraft} onChange={(event) => setDescDraft(event.target.value)} />
            </label>

            <label className="formrow">
              <span className="formrow__lab"><span>生图提示词</span><span className="formrow__count">{promptDraft.length} 字</span></span>
              <textarea
                ref={promptRef}
                className="assetedit__prompt"
                aria-label="生图提示词"
                value={promptDraft}
                onChange={(event) => setPromptDraft(event.target.value)}
                placeholder="写清轮廓、结构、材质与辨识点，可按视觉维度分段描述"
              />
            </label>

            <div className="formrow formrow--act assetedit__act">
              <label className="checkline" title="模型可提出美术补全建议，逐项确认后采用">
                <input type="checkbox" aria-label="允许提出美术补全建议" disabled={assetBusy} checked={allowDesignDetails} onChange={e => setAllowDesignDetails(e.target.checked)} />
                允许美术补全
              </label>
              <button
                type="button"
                className="btn btn--small"
                disabled={assetBusy || !version || dirty || styleDirty}
                title={dirty || styleDirty ? '请先保存修改' : '结合原文依据与同类资产展开专属视觉细节'}
                onClick={() => void regeneratePrompt()}
              >
                {busy === 'prompt' ? '展开中…' : '✦ 展开视觉细节'}
              </button>
            </div>
          </div>
        )}
      </div>
      {version && (
        <div className="assetpanel__foot">
          <span className={dirty ? 'warnline' : 'muted'} title={version.contentHash}>
            {dirty ? '有未保存的改动' : shortHash(version.contentHash)}
          </span>
          <div className="assetedit__footact">
            <button type="button" className="btn btn--ghost btn--small" disabled={assetBusy || promptDraft === (version.genPrompt ?? '')} onClick={() => { setPromptDraft(version.genPrompt ?? ''); setPromptSourceFingerprint(null); setError(null); }}>撤销提示词修改</button>
            <button
              type="button"
              className="btn btn--primary btn--small"
              disabled={!dirty || assetBusy}
              onClick={() => void saveVersion()}
            >
              {busy === 'save' ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function AssetBriefPanel({
  openPanel,
  detail,
  briefImage,
  briefTarget,
  briefDraft,
  assetBusy,
  busy,
  setBriefTarget,
  setBriefDraft,
  generateBrief,
  saveBrief,
}: {
  openPanel: DetailPanel | null;
  detail: AssetDetail;
  briefImage: AssetImageView | null;
  briefTarget: string | null;
  briefDraft: string;
  assetBusy: boolean;
  busy: string | null;
  setBriefTarget: (imageId: string | null) => void;
  setBriefDraft: (brief: string) => void;
  generateBrief: (imageId: string) => Promise<void>;
  saveBrief: () => Promise<void>;
}): JSX.Element {
  return (
    <section className={`assetpanel${openPanel === 'brief' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
      <div className="assetpanel__head">
        <span className="assetpanel__title">参考图形象描述</span>
        <span className="assetpanel__meta">{briefImage?.brief ? '已生成' : '未生成'}</span>
      </div>
      <div className="assetpanel__body">
        {briefImage ? (
          <div className="assetbrief">
            <div className="assetbrief__head">
              <span>
                形象描述 · {briefImage.isPrimary ? '主图' : '备选图'}
              </span>
              <div className="assetbrief__act">
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={assetBusy}
                  onClick={() => void generateBrief(briefImage.id)}
                >
                  {busy === 'brief' ? '看图生成中…' : briefImage.brief ? '✦ 重新看图生成' : '✦ 看图生成'}
                </button>
                {briefTarget !== (detail.images.find((image) => image.isPrimary) ?? detail.images[0])?.id && (
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    onClick={() => setBriefTarget((detail.images.find((image) => image.isPrimary) ?? detail.images[0])?.id ?? null)}
                  >
                    回到主图
                  </button>
                )}
              </div>
            </div>
            <textarea
              rows={3}
              aria-label="形象描述"
              value={briefDraft}
              onChange={(event) => setBriefDraft(event.target.value)}
              onBlur={() => void saveBrief()}
              placeholder="一句话说清这张图里长什么样；生成视频时随参考图一起交给模型"
            />
          </div>
        ) : (
          <p className="muted">先在下方候选图里选一张，再让模型看图写描述。</p>
        )}
      </div>
    </section>
  );
}
