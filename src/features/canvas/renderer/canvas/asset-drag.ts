import { computeImageNodeDimensions, generateId, useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';

export const STARMIX_ASSET_DRAG_TYPE = 'application/x-starmix-asset-image';

interface StarmixAssetDragPayload {
  id: string;
  assetId: string;
  versionId: string;
  imageId: string;
  name: string;
  imageUrl: string;
  filePath: string;
}

export function startStarmixAssetDrag(transfer: DataTransfer, asset: StarmixAssetDragPayload): void {
  transfer.clearData();
  transfer.setData(STARMIX_ASSET_DRAG_TYPE, JSON.stringify(asset));
  transfer.effectAllowed = 'copy';
}

/** 画布内拖放：落点即节点位置，节点数据保留 Starmix 资产身份，生成时可直接当参考图。 */
export async function dropStarmixAsset(raw: string, position: { x: number; y: number }): Promise<void> {
  let asset: StarmixAssetDragPayload;
  try {
    asset = JSON.parse(raw) as StarmixAssetDragPayload;
  } catch {
    useAppStore.getState().showToast('资产数据不可用', 'error');
    return;
  }
  if (!asset?.imageUrl || !asset.versionId) {
    useAppStore.getState().showToast('资产数据不可用', 'error');
    return;
  }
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
  useAppStore.getState().addNode({
    id: `node-${generateId()}`,
    type: 'source-image',
    position,
    data,
  });
  useAppStore.getState().showToast('已添加资产节点', 'success');
}
