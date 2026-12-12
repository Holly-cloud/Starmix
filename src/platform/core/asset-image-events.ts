// 资产图片集合的进程内变更信号。
// 资产域只管写入后通知；主进程负责把它广播给画布窗口，避免资产域依赖 Electron 窗口。

type AssetImageChangeListener = (assetId: string) => void;

const listeners = new Set<AssetImageChangeListener>();

export function onAssetImagesChanged(listener: AssetImageChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyAssetImagesChanged(assetId: string): void {
  if (!assetId) return;
  for (const listener of [...listeners]) {
    try {
      listener(assetId);
    } catch {
      // 通知失败不能影响已经完成的资产写入。
    }
  }
}
