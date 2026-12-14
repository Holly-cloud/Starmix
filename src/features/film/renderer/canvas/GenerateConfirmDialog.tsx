import type { JSX } from 'react';
import type { CanvasReferencePreview, CanvasSegmentView } from '../../../../platform/contract';

export function GenerateConfirmDialog({
  active,
  referencePreview,
  prompt,
  setConfirmGenerate,
  confirmAndGenerate,
}: {
  active: CanvasSegmentView;
  referencePreview: CanvasReferencePreview;
  prompt: string | null;
  setConfirmGenerate: (open: boolean) => void;
  confirmAndGenerate: () => Promise<void>;
}): JSX.Element {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="确认生成视频">
      <div className="dialog dialog--wide dialog--confirm-video">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">生成前最后确认</div>
            <h2 className="dialog__title">生成第 {active.seq} 段：{active.title}</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => setConfirmGenerate(false)}>
            返回编辑
          </button>
        </header>
        <div className="dialog__body">
          <div className="canvas__confirm-summary">
            <strong>将带入 {referencePreview.selectedImageIds.length} 张资产参考图</strong>
            <span>角色、场景和道具按下面已确认的图片保持一致。</span>
          </div>
          <div className="canvas__confirm-images">
            {referencePreview.groups.flatMap((group) => group.images.filter((image) => image.selected).map((image) => (
              <div key={image.id} className="canvas__confirm-image">
                {image.url ? <img src={image.url} alt={group.assetName + '参考图'} /> : <span>文件缺失</span>}
                <span>{group.assetName}</span>
              </div>
            )))}
            {referencePreview.selectedImageIds.length === 0 && <span className="canvas__meta">本次不带入资产参考图。</span>}
          </div>
          {referencePreview.selectedImageIds.length < referencePreview.groups.length && (
            <div className="dialog__note--warn">
              有 {referencePreview.groups.length - referencePreview.selectedImageIds.length} 个资产版本未带入。确认后才会开始调用视频服务。
            </div>
          )}
          {referencePreview.missingVersions.length > 0 && (
            <div className="dialog__note--warn">
              还有 {referencePreview.missingVersions.length} 个已绑定资产没有生成图
              （{referencePreview.missingVersions.map((version) => version.assetName).join('、')}）。
              本次会先按文字提示生成；建议回「图」里补齐，或把它设为暂不绑定。
            </div>
          )}
          <details className="splitpeek" open>
            <summary>实际发送的提示词</summary>
            <pre className="canvas__prompt">{prompt ?? '读取中…'}</pre>
          </details>
        </div>
        <footer className="dialog__foot">
          <button type="button" className="btn btn--ghost" onClick={() => setConfirmGenerate(false)}>
            继续调整
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void confirmAndGenerate()}>
            确认并生成
          </button>
        </footer>
      </div>
    </div>
  );
}
