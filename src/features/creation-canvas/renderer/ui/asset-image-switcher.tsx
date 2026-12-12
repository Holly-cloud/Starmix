import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';
import type { CreationCanvasAssetOption } from '../../contract';
import { starmixCanvasApi } from '../host/access';

interface StarmixAssetMeta {
  assetId?: string;
  versionId?: string;
  imageId?: string;
}

function readMeta(data: BaseNodeData | undefined): StarmixAssetMeta | undefined {
  if (data?.type !== 'source-image') return undefined;
  const meta = (data as { starmix?: StarmixAssetMeta }).starmix;
  return meta && typeof meta.assetId === 'string' && meta.assetId ? meta : undefined;
}

// 同一资产可能被多个节点引用，共享缓存与在途请求，避免每个节点各查一次。
const imageCache = new Map<string, CreationCanvasAssetOption[]>();
const inFlight = new Map<string, Promise<CreationCanvasAssetOption[]>>();
const cacheGeneration = new Map<string, number>();

function invalidateAssetImages(assetId: string): void {
  cacheGeneration.set(assetId, (cacheGeneration.get(assetId) ?? 0) + 1);
  imageCache.delete(assetId);
  inFlight.delete(assetId);
}

// 即使资产节点当前没挂在界面上（远景 LOD / 未渲染），也要让缓存失效，重新挂载时不能再用旧清单。
let assetImageEventsReady = false;
function ensureAssetImageEvents(): void {
  if (assetImageEventsReady || typeof window === 'undefined') return;
  const api = starmixCanvasApi();
  if (!api?.onAssetImagesChanged) return;
  assetImageEventsReady = true;
  api.onAssetImagesChanged(invalidateAssetImages);
}
ensureAssetImageEvents();

function requestAssetImages(assetId: string, force: boolean): Promise<CreationCanvasAssetOption[]> {
  if (!force) {
    const cached = imageCache.get(assetId);
    if (cached) return Promise.resolve(cached);
    const pending = inFlight.get(assetId);
    if (pending) return pending;
  }
  const api = starmixCanvasApi();
  if (!api?.listAssetImages) return Promise.reject(new Error('当前环境没有资产桥'));
  const generation = cacheGeneration.get(assetId) ?? 0;
  const request = api.listAssetImages(assetId).then((list) => {
    if ((cacheGeneration.get(assetId) ?? 0) === generation) imageCache.set(assetId, list);
    return list;
  }).finally(() => {
    inFlight.delete(assetId);
  });
  inFlight.set(assetId, request);
  return request;
}

/**
 * 资产节点的换图入口：只改这一个节点的展示图与资产图片身份，
 * 不动资产库里的主图或当前造型。下游连线节点读取的是节点实时数据，换完即生效。
 */
export default function StarmixAssetImageSwitcher({ nodeId }: { nodeId: string }) {
  const meta = useAppStore((state) => readMeta(state.nodes.find((node) => node.id === nodeId)?.data));
  const assetId = meta?.assetId;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [images, setImages] = useState<CreationCanvasAssetOption[]>([]);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
    setError('');
    if (!assetId) {
      setImages([]);
      return;
    }
    setImages(imageCache.get(assetId) ?? []);
    let cancelled = false;
    void requestAssetImages(assetId, false).then(
      (list) => { if (!cancelled) setImages(list); },
      (reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); },
    );
    return () => { cancelled = true; };
  }, [assetId]);

  // 资产库增删图片、切换主图或改名后，挂在画布上的节点跟着刷新清单与数量。
  useEffect(() => {
    if (!assetId) return;
    ensureAssetImageEvents();
    const api = starmixCanvasApi();
    if (!api?.onAssetImagesChanged) return;
    return api.onAssetImagesChanged((changedId) => {
      if (changedId !== assetId) return;
      invalidateAssetImages(assetId);
      void requestAssetImages(assetId, false).then(
        (list) => setImages(list),
        (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
      );
    });
  }, [assetId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const load = useCallback(async () => {
    if (!assetId) return;
    setOpen(true);
    setLoading(true);
    setError('');
    try {
      setImages(await requestAssetImages(assetId, true));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, [assetId]);

  const toggle = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    void load();
  }, [load, open]);

  const pick = useCallback((image: CreationCanvasAssetOption) => {
    const store = useAppStore.getState();
    const live = store.nodes.find((node) => node.id === nodeId);
    if (!live) return;
    const liveMeta = readMeta(live.data) ?? {};
    store.updateNodeData(nodeId, {
      imageUrl: image.imageUrl,
      thumbnailUrl: image.imageUrl,
      filePath: image.filePath,
      starmix: {
        ...liveMeta,
        assetId: image.assetId,
        versionId: image.versionId,
        imageId: image.imageId,
      },
    } as Partial<BaseNodeData>);
    store.showToast(`已切换到「${image.versionLabel || image.name}」`, 'success');
    setOpen(false);
  }, [nodeId]);

  if (!assetId) return null;

  const currentIndex = images.findIndex((image) => image.id === meta?.imageId);
  const countText = images.length > 0
    ? currentIndex >= 0 ? `${currentIndex + 1}/${images.length}` : `${images.length} 图`
    : '';

  return (
    <div
      ref={rootRef}
      className="nodrag nopan absolute bottom-2 left-2 z-[45]"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        data-starmix-asset-switch
        className="flex items-center gap-1 rounded-full border border-canvas-border bg-canvas-surface px-2 py-1 text-[10px] text-canvas-text shadow-sm transition-colors hover:border-brand"
        title={countText ? `切换资产图片（共 ${images.length} 张）` : '切换资产图片'}
        aria-label="切换资产图片"
        aria-expanded={open}
        onClick={toggle}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M7 7h11l-3-3" />
          <path d="M17 17H6l3 3" />
        </svg>
        <span>资产{countText ? ` ${countText}` : ''}</span>
      </button>
      {open && (
        <div
          data-starmix-asset-switch-panel
          className="absolute bottom-full left-0 mb-2 w-60 rounded-xl border border-canvas-border bg-canvas-surface p-2 text-canvas-text shadow-2xl"
        >
          <div className="flex items-center justify-between px-1 pb-1.5">
            <span className="text-[11px] font-medium">切换资产图片</span>
            <button
              type="button"
              className="text-[10px] text-canvas-text-muted transition-colors hover:text-canvas-text"
              onClick={(event) => { event.stopPropagation(); void load(); }}
            >
              刷新
            </button>
          </div>
          {loading && <p className="px-1 py-2 text-[11px] text-canvas-text-muted">读取中…</p>}
          {!loading && error && <p className="px-1 py-2 text-[11px] text-red-300">{error}</p>}
          {!loading && !error && images.length === 0 && (
            <p className="px-1 py-2 text-[11px] text-canvas-text-muted">这个资产还没有可用图片。</p>
          )}
          {!loading && !error && images.length > 0 && (
            <>
              {images.length === 1 && (
                <p className="px-1 pb-1 text-[10px] text-canvas-text-muted">这个资产只有一张图片。</p>
              )}
              <div className="ui-scroll grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto">
                {images.map((image) => {
                  const current = image.id === meta?.imageId;
                  return (
                    <button
                      key={image.id}
                      type="button"
                      data-starmix-asset-image-item
                      className={`overflow-hidden rounded-md border text-left transition-colors ${current ? 'border-brand' : 'border-canvas-border hover:border-brand'}`}
                      title={image.versionLabel || image.name}
                      onClick={(event) => { event.stopPropagation(); pick(image); }}
                    >
                      <img
                        src={image.imageUrl}
                        alt={image.versionLabel || image.name}
                        className="aspect-square w-full object-cover"
                        draggable={false}
                      />
                      <span className={`block truncate px-1 py-0.5 text-[9px] ${current ? 'text-brand' : 'text-canvas-text-muted'}`}>
                        {image.versionLabel || '图片'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
