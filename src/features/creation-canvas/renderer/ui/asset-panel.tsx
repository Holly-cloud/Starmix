import { useCallback, useEffect, useState } from 'react';
import { Panel, useReactFlow } from '@xyflow/react';
import { computeImageNodeDimensions, generateId, useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';
import { startStarmixAssetDrag } from '../canvas/asset-drag';
import { starmixCanvasApi } from '../host/access';

interface HostAsset {
  id: string;
  assetId: string;
  versionId: string;
  imageId: string;
  name: string;
  assetType: string;
  versionLabel: string;
  imageUrl: string;
  filePath: string;
}

interface AssetHostApi {
  listAssets(projectId: string): Promise<HostAsset[]>;
}

function host(): AssetHostApi | undefined {
  return starmixCanvasApi();
}

function starmixProjectId(): string {
  return new URLSearchParams(window.location.search).get('projectId') || '';
}

export default function StarmixAssetPanel() {
  const { screenToFlowPosition } = useReactFlow();
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<HostAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    const api = host();
    const projectId = starmixProjectId();
    if (!api || !projectId) {
      setError('画布没有拿到项目上下文');
      return;
    }
    setLoading(true);
    setError('');
    api.listAssets(projectId).then(
      (list) => {
        setAssets(list);
        setLoading(false);
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setLoading(false);
      },
    );
  }, []);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const insert = useCallback(async (asset: HostAsset, at?: { x: number; y: number }) => {
    const position = at ?? screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const dimensions = await computeImageNodeDimensions(asset.imageUrl).catch(() => null);
    const data = {
      type: 'source-image',
      role: 'source',
      status: 'success',
      label: asset.name,
      imageUrl: asset.imageUrl,
      filePath: asset.filePath,
      starmix: { assetId: asset.assetId, versionId: asset.versionId, imageId: asset.imageId },
      ...(dimensions ?? {}),
    } as unknown as BaseNodeData;
    const store = useAppStore.getState();
    store.addNode({ id: `node-${generateId()}`, type: 'source-image', position, data });
    store.showToast('已添加资产节点', 'success');
    setOpen(false);
  }, [screenToFlowPosition]);

  return (
    <>
      <Panel position="top-center" className="!m-2 flex items-center gap-2">
        <button
          type="button"
          data-starmix-assets-toggle
          className={`ui-btn ${open ? 'ui-btn--primary' : 'ui-btn--secondary'}`}
          onClick={() => setOpen((value) => !value)}
        >
          资产
        </button>
        <button
          type="button"
          data-starmix-history-toggle
          className="ui-btn ui-btn--secondary"
          onClick={() => useAppStore.getState().setHistoryPanelOpen(true)}
        >
          输出历史
        </button>
      </Panel>
      {open && (
        <div
          data-starmix-assets-panel
          className="fixed bottom-16 right-3 top-16 z-[60] flex w-80 flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface text-canvas-text shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-canvas-border px-3 py-2">
            <span className="text-sm font-medium">项目资产</span>
            <button type="button" className="ui-btn ui-btn--link ui-btn--sm" onClick={() => setOpen(false)}>
              收起
            </button>
          </div>
          <div className="ui-scroll min-h-0 flex-1 p-2">
            {loading && <p className="p-2 text-xs text-canvas-text-muted">读取中…</p>}
            {!loading && error && <p className="p-2 text-xs text-canvas-text-muted">{error}</p>}
            {!loading && !error && assets.length === 0 && (
              <p className="p-2 text-xs text-canvas-text-muted">这个项目还没有资产图。</p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {assets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  draggable
                  data-starmix-asset-item
                  className="group flex cursor-grab flex-col overflow-hidden rounded-lg border border-canvas-border bg-canvas-bg text-left transition-colors hover:border-brand active:cursor-grabbing"
                  title={`${asset.name}${asset.versionLabel ? ` · ${asset.versionLabel}` : ''}（点击插入资产节点，或拖到画布）`}
                  onDragStart={(event) => startStarmixAssetDrag(event.dataTransfer, asset)}
                  onClick={() => void insert(asset)}
                >
                  <img src={asset.imageUrl} alt={asset.name} className="aspect-square w-full object-cover" draggable={false} />
                  <span className="truncate px-1.5 py-1 text-[11px] text-canvas-text-muted group-hover:text-canvas-text">{asset.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
