import type { Dispatch, JSX, RefObject, SetStateAction } from 'react';
import { Trash2 } from 'lucide-react';
import type { AssetDetail, AssetImageView } from '../../../platform/contract';
import type { AssetImageMode, ProjectAssetStyle } from '../contract';

const ROLE_LABEL: Record<string, string> = {
  sheet: '设定板',
  front: '单人像',
  group: '群像',
  prop: '道具',
  scene: '场景',
};

const VIEW_LABEL: Record<string, string> = {
  front: '平视全景',
  top: '俯视',
  back: '反向平视',
  'back-top': '反向俯视',
  board: '四视图整图',
  grid: '整图未切分',
};

function imageLabel(image: { role: string; viewLabel?: string }): string {
  const role = ROLE_LABEL[image.role] ?? '参考图';
  const view = image.viewLabel ? VIEW_LABEL[image.viewLabel] ?? image.viewLabel : '';
  return view ? `${role} · ${view}` : role;
}

export function AssetImageGrid({
  detail,
  showAllCandidates,
  stripImages,
  hiddenImages,
  stageImage,
  broken,
  moreOpen,
  assetBusy,
  dirty,
  styleDirty,
  styleState,
  selectedGenerating,
  imageMode,
  moreBtnRef,
  morePopRef,
  setStageImageId,
  setMoreOpen,
  setBroken,
  promoteImage,
  generateImage,
  addImage,
  removeImage,
}: {
  detail: AssetDetail;
  showAllCandidates: boolean;
  stripImages: AssetImageView[];
  hiddenImages: AssetImageView[];
  stageImage: AssetImageView | null;
  broken: string[];
  moreOpen: boolean;
  assetBusy: boolean;
  dirty: boolean;
  styleDirty: boolean;
  styleState: ProjectAssetStyle | null;
  selectedGenerating: boolean;
  imageMode: AssetImageMode;
  moreBtnRef: RefObject<HTMLButtonElement | null>;
  morePopRef: RefObject<HTMLDivElement | null>;
  setStageImageId: (imageId: string) => void;
  setMoreOpen: Dispatch<SetStateAction<boolean>>;
  setBroken: Dispatch<SetStateAction<string[]>>;
  promoteImage: (imageId: string) => Promise<void>;
  generateImage: () => void;
  addImage: () => Promise<void>;
  removeImage: (imageId: string) => Promise<void>;
}): JSX.Element {
  return (
    <div className="assetrail assetrail--inlist">
      <div className="assetrail__title">{showAllCandidates ? '全部造型参考图' : '当前造型参考图'}</div>
      <div className="images assetrail__strip">
        {stripImages.map((image) => (
          <button
            key={image.id}
            type="button"
            title={`${image.versionLabel} · ${imageLabel(image)}${image.isPrimary ? '' : ' · 右键设为主图'}`}
            className={`thumb assetrail__thumb${image.id === stageImage?.id ? ' assetrail__thumb--active' : ''}${image.stale ? ' thumb--stale' : ''}${image.isPrimary ? ' thumb--primary' : ''}`}
            onClick={() => setStageImageId(image.id)}
            onContextMenu={(event) => {
              event.preventDefault();
              void promoteImage(image.id);
            }}
          >
            {broken.includes(image.id) ? (
              <span className="thumb__missing">
                <span>缺失</span>
              </span>
            ) : (
              <img
                src={image.url}
                alt={detail.name}
                className="thumb__img"
                onError={() => setBroken((prev) => (prev.includes(image.id) ? prev : [...prev, image.id]))}
              />
            )}
            {image.isPrimary && <span className="assetrail__primary">主</span>}
          </button>
        ))}
        {hiddenImages.length > 0 && (
          <button
            ref={moreBtnRef}
            type="button"
            className="thumb thumb--add assetmore__thumb"
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-label={`查看其余 ${hiddenImages.length} 张参考图`}
            title={`其余 ${hiddenImages.length} 张参考图`}
            onClick={() => setMoreOpen((value) => !value)}
          >
            <span className="assetmore__face">
              <span>更多</span>
              <small>+{hiddenImages.length}</small>
            </span>
          </button>
        )}
        <button
          type="button"
          className="thumb thumb--add thumb--gen"
          disabled={assetBusy || dirty || styleDirty || !styleState?.configured}
          title={
            dirty || styleDirty
              ? '请先保存修改'
              : styleState?.configured
                ? '按当前造型文字与全局风格生成参考图'
                : '请先在页面顶部确定项目全局风格'
          }
          onClick={() => void generateImage()}
        >
          <span>
            {selectedGenerating
              ? '生成中…'
              : `✦ 生成${
                  imageMode === 'four-view'
                    ? '四视图'
                    : imageMode === 'sheet'
                      ? detail.type === 'scene' ? '场景图' : detail.type === 'prop' ? '道具图' : '设定板'
                      : imageMode === 'portrait'
                        ? '单人像'
                        : '群像'
                }`}
          </span>
        </button>
        <button
          type="button"
          className="thumb thumb--add"
          disabled={assetBusy}
          onClick={() => void addImage()}
        >
          <span>+ 上传</span>
        </button>
        {stageImage && (
          <button
            type="button"
            className="thumb assetrail__delete"
            disabled={assetBusy}
            title="删除当前参考图"
            aria-label="删除当前参考图"
            onClick={() => void removeImage(stageImage.id)}
          >
            <Trash2 aria-hidden="true" />
          </button>
        )}
      </div>

      {moreOpen && hiddenImages.length > 0 && (
        <div className="assetmorepop" ref={morePopRef} role="dialog" aria-label={`其余 ${hiddenImages.length} 张参考图`}>
          {hiddenImages.map((image) => (
            <button
              key={image.id}
              type="button"
              title={`${image.versionLabel} · ${imageLabel(image)}${image.isPrimary ? '' : ' · 右键设为主图'}`}
              className={`thumb assetmorepop__item${image.id === stageImage?.id ? ' assetmorepop__item--active' : ''}`}
              onClick={() => setStageImageId(image.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                void promoteImage(image.id);
              }}
            >
              {broken.includes(image.id) ? (
                <span className="thumb__missing">
                  <span>缺失</span>
                </span>
              ) : (
                <img
                  src={image.url}
                  alt={detail.name}
                  className="thumb__img"
                  onError={() => setBroken((prev) => (prev.includes(image.id) ? prev : [...prev, image.id]))}
                />
              )}
              {image.isPrimary && <span className="assetrail__primary">主</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
