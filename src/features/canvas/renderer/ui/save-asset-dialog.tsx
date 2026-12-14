import { useEffect, useState } from 'react';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';
import { starmixCanvasApi } from '../host/access';

interface HostAsset {
  id: string;
  assetId: string;
  versionId: string;
  name: string;
  versionLabel: string;
  imageUrl: string;
}

interface HostApi {
  listAssets(projectId: string): Promise<HostAsset[]>;
  saveImageToAssetVersion(input: {
    projectId: string;
    versionId: string;
    filePath?: string;
    fileUrl?: string;
  }): Promise<void>;
}

function host(): HostApi | undefined {
  return starmixCanvasApi();
}

/** 把当前图片节点存成项目资产版本；只列出已有资产，避免在画布里再造一套资产创建流程。 */
export default function StarmixSaveAssetDialog({ nodeId, onClose }: { nodeId: string; onClose: () => void }) {
  const projectId = useAppStore((state) => state.currentProjectId);
  const nodeData = useAppStore((state) => state.nodes.find((node) => node.id === nodeId)?.data) as
    | (BaseNodeData & { filePath?: string })
    | undefined;
  const [assets, setAssets] = useState<HostAsset[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const api = host();
    if (!api || !projectId) {
      setError('当前环境没有资产桥');
      return;
    }
    api.listAssets(projectId).then(setAssets, (reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason));
    });
  }, [projectId]);

  const save = async (asset: HostAsset) => {
    const api = host();
    if (!api || busyId || !projectId) return;
    setBusyId(asset.versionId);
    setError('');
    try {
      await api.saveImageToAssetVersion({
        projectId,
        versionId: asset.versionId,
        filePath: nodeData?.filePath,
        fileUrl: nodeData?.imageUrl || nodeData?.thumbnailUrl,
      });
      useAppStore.getState().showToast(`已存入「${asset.name}」`, 'success');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-6"
      data-starmix-save-asset-dialog
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[80vh] w-[420px] flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface text-canvas-text shadow-2xl">
        <div className="flex items-center justify-between border-b border-canvas-border px-4 py-3">
          <div>
            <p className="text-sm font-medium">存为资产版本</p>
            <p className="text-xs text-canvas-text-muted">选择造型后，这张图会复制进资产库成为新图。</p>
          </div>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="ui-scroll min-h-0 flex-1 p-3">
          {error && <p className="mb-2 rounded bg-red-500/10 px-2 py-1 text-xs text-red-300">{error}</p>}
          {assets.length === 0 && !error && <p className="p-2 text-xs text-canvas-text-muted">这个项目还没有资产。</p>}
          <div className="grid grid-cols-2 gap-2">
            {assets.map((asset) => (
              <button
                key={asset.id}
                type="button"
                className="group flex flex-col overflow-hidden rounded-lg border border-canvas-border bg-canvas-bg text-left transition-colors hover:border-brand disabled:opacity-60"
                disabled={busyId !== null}
                onClick={() => void save(asset)}
              >
                <img src={asset.imageUrl} alt={asset.name} className="aspect-square w-full object-cover" draggable={false} />
                <span className="truncate px-1.5 py-1 text-[11px] text-canvas-text-muted group-hover:text-canvas-text">
                  {busyId === asset.versionId ? '保存中…' : `${asset.name}${asset.versionLabel ? ` · ${asset.versionLabel}` : ''}`}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
