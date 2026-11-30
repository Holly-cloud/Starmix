import { useState } from 'react';
import type { JSX } from 'react';
import { FolderOpen, ImagePlus, Upload, Video } from 'lucide-react';
import type { CreationCanvasAssetOption } from '../../../../platform/contract';

/**
 * 画布空白处右键弹出的新建菜单。
 *
 * 顶栏不再放新建按钮，所有新建入口都收在这里。
 */
export function CanvasContextMenu({
  position,
  assets,
  onClose,
  onCreateImage,
  onCreateVideo,
  onImport,
  onAddAsset,
}: {
  position: { x: number; y: number };
  assets: CreationCanvasAssetOption[];
  onClose: () => void;
  onCreateImage: () => void;
  onCreateVideo: () => void;
  onImport: () => void;
  onAddAsset: (assetId: string) => void;
}): JSX.Element {
  const [assetsOpen, setAssetsOpen] = useState(false);
  const left = Math.max(8, Math.min(position.x, window.innerWidth - 230));
  const top = Math.max(8, Math.min(position.y, window.innerHeight - 210));

  const item =
    'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-surface-hover hover:text-surface-hover-foreground';

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        onContextMenu={(event) => event.preventDefault()}
      />
      <div
        className="fixed z-50 w-52 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        style={{ left, top }}
      >
        <button type="button" className={item} onClick={onCreateImage}>
          <ImagePlus className="size-3.5 shrink-0 text-muted-foreground" />
          新建图片生成
        </button>
        <button type="button" className={item} onClick={onCreateVideo}>
          <Video className="size-3.5 shrink-0 text-muted-foreground" />
          新建视频生成
        </button>
        <button type="button" className={item} onClick={onImport}>
          <Upload className="size-3.5 shrink-0 text-muted-foreground" />
          导入本地图片
        </button>
        <div className="my-1 h-px bg-border" />
        <div
          className="relative"
          onMouseEnter={() => setAssetsOpen(true)}
          onMouseLeave={() => setAssetsOpen(false)}
        >
          <button
            type="button"
            className={item}
            disabled={assets.length === 0}
            onClick={() => setAssetsOpen((open) => !open)}
          >
            <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1 truncate">从资产库添加</span>
            <span className="text-muted-foreground">›</span>
          </button>
          {assets.length === 0 && (
            <p className="px-2 pb-1 text-[10.5px] text-muted-foreground">资产库暂无图片</p>
          )}
          {assetsOpen && assets.length > 0 && (
            <div className="absolute left-full top-0 z-10 ml-1 w-56 rounded-lg border border-border bg-popover p-1 shadow-lg">
              {assets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  className={item}
                  onClick={() => onAddAsset(asset.id)}
                >
                  <span className="size-6 shrink-0 overflow-hidden rounded bg-muted">
                    {asset.imageUrl && <img className="size-full object-cover" src={asset.imageUrl} alt="" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                  <span className="shrink-0 text-[10.5px] text-muted-foreground">{asset.versionLabel}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
