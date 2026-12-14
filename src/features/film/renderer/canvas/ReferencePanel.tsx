import type { JSX } from 'react';
import type { CanvasReferencePreview } from '../../../../platform/contract';

export const REFERENCE_ROLE_LABEL: Record<string, string> = { subject: '角色', scene: '场景', prop: '道具' };

export function ReferencePanel({
  referencesLoading,
  referencePreview,
  referenceError,
  skipBusy,
  briefBusy,
  resetReferenceImages,
  onOpenAssets,
  setReferenceSkip,
  writeReferenceBrief,
  chooseReferenceImage,
}: {
  referencesLoading: boolean;
  referencePreview: CanvasReferencePreview | null;
  referenceError: string | null;
  skipBusy: string | null;
  briefBusy: string | null;
  resetReferenceImages: () => void;
  onOpenAssets: () => void;
  setReferenceSkip: (assetVersionId: string, skipped: boolean) => Promise<void>;
  writeReferenceBrief: (imageId: string) => Promise<void>;
  chooseReferenceImage: (assetVersionId: string, imageId: string | null) => void;
}): JSX.Element {
  return (
<section className="canvas__references" aria-label="生成前确认参考图">
  <div className="canvas__references-head">
    <div>
      <strong>生成前确认参考图</strong>
      <span className="canvas__meta">
        {referencesLoading
          ? '读取中…'
          : referencePreview
             ? (referencePreview.selectionConfirmed ? '已确认 · ' : '') + referencePreview.selectedImageIds.length + ' 张 · ' + referencePreview.groups.length + ' 个资产版本'
            : '尚未读取'}
      </span>
    </div>
    {referencePreview && referencePreview.defaultImageIds.join('|') !== referencePreview.selectedImageIds.join('|') && (
      <button type="button" className="btn btn--small btn--ghost" onClick={resetReferenceImages}>
        恢复默认
      </button>
    )}
  </div>
  {referencePreview && referencePreview.missingVersions.length > 0 && (
    <div className="canvas__asset-gaps" role="status">
      <div className="canvas__asset-gaps-head">
        <strong>有 {referencePreview.missingVersions.length} 个已绑定资产还没有生成图</strong>
        <span className="canvas__meta">这些资产这次不会带入；补齐后才会成为参考图。</span>
      </div>
      <ul className="canvas__asset-gaps-list">
        {referencePreview.missingVersions.map((version) => (
          <li key={version.assetVersionId}>
            <span>
              {version.assetName} · {version.versionLabel}
              <span className="canvas__meta"> · {REFERENCE_ROLE_LABEL[version.role] ?? version.role}</span>
            </span>
            <span className="canvas__asset-gaps-actions">
              <button type="button" className="btn btn--small btn--ghost" onClick={onOpenAssets}>
                去图里补建
              </button>
              <button
                type="button"
                className="btn btn--small btn--ghost"
                disabled={skipBusy !== null}
                onClick={() => void setReferenceSkip(version.assetVersionId, true)}
              >
                {skipBusy === version.assetVersionId ? '处理中…' : '暂不绑定'}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )}
  {referencePreview && referencePreview.skippedVersions.length > 0 && (
    <div className="canvas__asset-skipped">
      <span className="canvas__meta">已暂不绑定：</span>
      {referencePreview.skippedVersions.map((version) => (
        <span key={version.assetVersionId} className="canvas__asset-skipped-item">
          {version.assetName} · {version.versionLabel}
          <button
            type="button"
            className="btn btn--small btn--ghost"
            disabled={skipBusy !== null}
            onClick={() => void setReferenceSkip(version.assetVersionId, false)}
          >
            {skipBusy === version.assetVersionId ? '处理中…' : '恢复提醒'}
          </button>
        </span>
      ))}
    </div>
  )}
  {referenceError ? (
    <div className="canvas__references-empty canvas__references-empty--error">{referenceError}</div>
  ) : referencesLoading ? (
    <div className="canvas__references-empty">正在读取本段所需资产…</div>
  ) : !referencePreview || referencePreview.groups.length === 0 ? (
    <div className="canvas__references-empty">
      {referencePreview && (referencePreview.missingVersions.length > 0 || referencePreview.skippedVersions.length > 0)
        ? '本段绑定的资产都还没有可用的图，将只按文字提示生成。'
        : '本段没有绑定可用的资产参考图，将按文字提示生成。'}
    </div>
  ) : (
    <div className="canvas__reference-groups">
      {referencePreview.groups.map((group) => {
        const target = group.images.find((image) => image.id === group.selectedImageId) ?? null;
        return (
        <div key={group.assetVersionId} className="canvas__reference-group">
          <div className="canvas__reference-group-head">
            <div>
              <strong>{group.assetName}</strong>
              <span className="canvas__meta">
                {REFERENCE_ROLE_LABEL[group.role] ?? group.role} · {group.versionLabel}
              </span>
            </div>
            <div className="canvas__reference-group-act">
              {target && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  disabled={briefBusy !== null}
                  title={target.brief ? '这张图已有形象描述，重新看图生成' : '让模型看一眼这张图，写一句外形描述'}
                  onClick={() => void writeReferenceBrief(target.id)}
                >
                  {briefBusy === target.id ? '看图生成中…' : target.brief ? '✦ 重写描述' : '✦ 写描述'}
                </button>
              )}
              <button
                type="button"
                className="btn btn--small btn--ghost"
                aria-pressed={group.selectedImageId === null}
                onClick={() => chooseReferenceImage(group.assetVersionId, null)}
              >
                不带入
              </button>
            </div>
          </div>
          <div className="canvas__reference-grid">
            {group.images.map((image) => (
              <button
                key={image.id}
                type="button"
                className={'canvas__reference-card' + (image.selected ? ' canvas__reference-card--selected' : '') + (!image.available ? ' canvas__reference-card--missing' : '')}
                aria-pressed={image.selected}
                disabled={!image.available}
                title={image.available ? (image.isPrimary ? '主图，点击切换为本次参考图' : '备选图，点击使用') : '文件缺失'}
                onClick={() => chooseReferenceImage(group.assetVersionId, image.id)}
              >
                {image.url ? <img src={image.url} alt={group.assetName + '参考图'} /> : <span>文件缺失</span>}
                <span className="canvas__reference-card-meta">
                  {image.isPrimary ? '主图' : '备选'}{image.selected ? ' · 已选' : ''}{image.stale ? (image.staleReason === 'description_changed' ? ' · 文字已变' : ' · 风格待核对') : ''}
                </span>
              </button>
            ))}
          </div>
          {target?.brief && <p className="canvas__reference-brief">{target.brief}</p>}
          {group.selectedImageId === null && (
            <span className="canvas__references-warning">这个资产版本不会带入本次生成</span>
          )}
        </div>
        );
      })}
    </div>
  )}
  {referencePreview?.groups.some(group => group.images.some(image => image.selected && image.stale)) && (
    <div className="canvas__references-warning">所选参考图的文字或全局风格需要复核。请在资产页查看大图，确认风格或重新生成后再使用。</div>
  )}
  {referencePreview && referencePreview.selectedImageIds.length < referencePreview.groups.length && (
    <div className="canvas__references-warning">
      有 {referencePreview.groups.length - referencePreview.selectedImageIds.length} 个资产版本未带入；请确认这是有意选择。
    </div>
  )}
</section>
  );
}
