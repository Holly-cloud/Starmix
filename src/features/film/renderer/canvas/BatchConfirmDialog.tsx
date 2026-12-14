import type { JSX } from 'react';
import type { CanvasBoard, CanvasReferencePreview } from '../../../../platform/contract';

export function BatchConfirmDialog({
  batchPreview,
  board,
  setBatchPreview,
  setActiveId,
  generateAll,
}: {
  batchPreview: CanvasReferencePreview[];
  board: CanvasBoard | null;
  setBatchPreview: (preview: CanvasReferencePreview[] | null) => void;
  setActiveId: (segmentId: string) => void;
  generateAll: () => Promise<void>;
}): JSX.Element {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="确认批量生成视频">
      <div className="dialog dialog--wide dialog--confirm-video">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">批量生成前检查</div>
            <h2 className="dialog__title">确认 {batchPreview.length} 段的参考图</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => setBatchPreview(null)}>
            返回编辑
          </button>
        </header>
        <div className="dialog__body">
          <p className="canvas__references-note">每段都会按下面的数量提交。需要更换或取消图片时，点击对应段落的“编辑本段”，调整完成后重新打开批量检查。</p>
          <div className="canvas__batch-list">
            {batchPreview.map((preview) => {
              const segment = board?.segments.find((item) => item.id === preview.segmentId);
              const selectedImages = preview.groups.flatMap((group) => group.images.filter((image) => image.selected).map((image) => ({ image, assetName: group.assetName })));
              return (
                <div key={preview.segmentId} className="canvas__batch-row">
                  <div className="canvas__batch-row-head">
                    <div>
                      <strong>第 {segment?.seq ?? '—'} 段 · {segment?.title ?? '—'}</strong>
                      <span className="canvas__meta">已选 {preview.selectedImageIds.length} 张 / {preview.groups.length} 个资产版本</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      onClick={() => {
                        setBatchPreview(null);
                        setActiveId(preview.segmentId);
                      }}
                    >
                      编辑本段
                    </button>
                  </div>
                  <div className="canvas__batch-thumbs">
                    {selectedImages.length > 0 ? selectedImages.map(({ image, assetName }) => (
                      <div key={image.id} className="canvas__batch-thumb" title={assetName}>
                        {image.url ? <img src={image.url} alt={assetName + '参考图'} /> : <span>文件缺失</span>}
                        <span>{assetName}</span>
                      </div>
                    )) : <span className="canvas__meta">本段不带入资产参考图</span>}
                  </div>
                  {preview.selectedImageIds.length < preview.groups.length && (
                    <span className="canvas__references-warning">有 {preview.groups.length - preview.selectedImageIds.length} 个资产版本未带入</span>
                  )}
                  {preview.missingVersions.length > 0 && (
                    <span className="canvas__references-warning">
                      有 {preview.missingVersions.length} 个已绑定资产还没生成图
                    </span>
                  )}
                  {preview.skippedVersions.length > 0 && (
                    <span className="canvas__meta">已暂不绑定 {preview.skippedVersions.length} 个</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <footer className="dialog__foot">
          <button type="button" className="btn btn--ghost" onClick={() => setBatchPreview(null)}>
            继续调整
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void generateAll()}>
            确认并生成全部
          </button>
        </footer>
      </div>
    </div>
  );
}
