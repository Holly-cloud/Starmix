import { useState } from 'react';
import type { JSX } from 'react';
import type { AssetExtractionExisting, AssetExtractionPreview, AssetType } from '../../../../platform/contract';
import { messageOf } from '../../../../renderer/src/lib/errors';

const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };

function stateOf(item: AssetExtractionExisting, keep: Set<string>): { label: string; tone: string } {
  if (keep.has(item.assetId)) return { label: '保留原资产', tone: 'keep' };
  if (item.referenced) {
    return item.sameName
      ? { label: '同名 · 解绑并清空', tone: 'update' }
      : { label: '被分镜引用 · 解绑并删除', tone: 'remove' };
  }
  return item.sameName
    ? { label: '同名 · 将被覆盖', tone: 'replace' }
    : { label: '本次未提取 · 将被删除', tone: 'remove' };
}

/**
 * 覆盖式提取的确认弹窗。
 *
 * 默认不保留任何现有资产；勾选后该资产不会被覆盖或删除，并与新批次合并。
 * 被分镜引用的资产无法删除，只会在同名时原地更新，避免破坏镜头绑定。
 */
export function AssetExtractionDialog({
  preview,
  onClose,
  onApply,
}: {
  preview: AssetExtractionPreview;
  onClose: () => void;
  onApply: (keepAssetIds: string[]) => Promise<void>;
}): JSX.Element {
  const [keep, setKeep] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (assetId: string): void => {
    setKeep((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  const apply = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await onApply([...keep]);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="presentation">
      <section className="dialog dialog--extraction" role="dialog" aria-modal="true" aria-label="再次提取确认">
        <div className="dialog__head">
          <div>
            <h3 className="dialog__title">再次提取确认</h3>
            <p className="dialog__note">清空当前资产库并写入本次提取的 {preview.candidates.length} 个资产。</p>
          </div>
          <button type="button" className="dialog__close" aria-label="关闭" onClick={onClose} disabled={busy}>
            ×
          </button>
        </div>

        <div className="dialog__body">
          <p className="dialog__note">
            未勾选的现有资产一律清空，不会以“被分镜引用”等理由自动保留。
            被分镜引用的资产会先解除镜头绑定再删除；如不希望破坏绑定，请在列表中勾选保留。
          </p>

          <div className="extractdlg__stats">
            <span>现有 {preview.existing.length}</span>
            <span>本次提取 {preview.candidates.length}</span>
            <span>已选择保留 {keep.size}</span>
          </div>

          <div className="extractdlg__tools">
            <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => setKeep(new Set(preview.existing.map((item) => item.assetId)))}>
              全选保留
            </button>
            <button type="button" className="btn btn--ghost btn--small" disabled={busy || keep.size === 0} onClick={() => setKeep(new Set())}>
              全部不保留
            </button>
          </div>

          {preview.existing.length > 0 ? (
            <div className="extractdlg__list" role="group" aria-label="现有资产保留选择">
              {preview.existing.map((item) => {
                const state = stateOf(item, keep);
                return (
                  <label key={item.assetId} className={`extractrow${keep.has(item.assetId) ? ' extractrow--kept' : ''}`}>
                    <input type="checkbox" checked={keep.has(item.assetId)} disabled={busy} onChange={() => toggle(item.assetId)} />
                    <span className="extractrow__name">
                      {item.name}
                      {item.isGroup && <span className="badge badge--group">群像</span>}
                    </span>
                    <span className="extractrow__meta">
                      {TYPE_LABEL[item.type]} · {item.versionCount} 造型 · {item.imageCount} 张图
                    </span>
                    <span className={`extractrow__state extractrow__state--${state.tone}`}>{state.label}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <div className="extractdlg__empty">资产库还没有现有资产，本次将直接写入。</div>
          )}

          <details className="extractdlg__candidates">
            <summary>查看本次提取的资产</summary>
            <p>{preview.candidates.map((item) => `${item.name}（${TYPE_LABEL[item.type]}）`).join('、')}</p>
          </details>

          {preview.skipped.length > 0 && (
            <p className="muted">模型输出中有 {preview.skipped.length} 条未通过校验，不会写入：{preview.skipped.map((item) => item.name).join('、')}</p>
          )}

          {error && (
            <div className="alert">
              <strong>覆盖失败</strong>
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="dialog__foot">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void apply()}>
            {busy ? '写入中…' : '覆盖并写入'}
          </button>
        </div>
      </section>
    </div>
  );
}
