import type { Dispatch, JSX, SetStateAction } from 'react';
import type { AssetSourceState } from '../../../platform/contract';
import type { AssetStyleProfile } from '../contract';
import { AssetStylePills } from '../generate/renderer/AssetStylePills';
import type { AssetStyleField } from '../generate/renderer/AssetStylePills';

export function AssetToolBars({
  styleDraft,
  styleField,
  styleDirty,
  styleError,
  busy,
  pageBusy,
  sourceLabel,
  sourceReady,
  sourceState,
  missingAssets,
  missingSelected,
  missingOpen,
  setStyleDraft,
  setStyleField,
  setMissingOpen,
  closeStyleField,
  reloadStyle,
  toggleAllMissing,
  toggleMissing,
  extractMissing,
}: {
  styleDraft: AssetStyleProfile;
  styleField: AssetStyleField | null;
  styleDirty: boolean;
  styleError: string | null;
  busy: string | null;
  pageBusy: boolean;
  sourceLabel: string;
  sourceReady: boolean;
  sourceState: AssetSourceState | null;
  missingAssets: string[];
  missingSelected: string[];
  missingOpen: boolean;
  setStyleDraft: (next: AssetStyleProfile) => void;
  setStyleField: (field: AssetStyleField) => void;
  setMissingOpen: Dispatch<SetStateAction<boolean>>;
  closeStyleField: () => void;
  reloadStyle: () => void;
  toggleAllMissing: () => void;
  toggleMissing: (name: string) => void;
  extractMissing: (targets: string[]) => Promise<void>;
}): JSX.Element {
  return (
    <div className="assetbars">
      <AssetStylePills
        draft={styleDraft}
        active={styleField}
        dirty={styleDirty}
        saving={busy === 'style'}
        error={styleError}
        onChange={setStyleDraft}
        onOpen={(field) => {
          setStyleField(field);
        }}
        onClose={closeStyleField}
        onReload={reloadStyle}
      />

      {missingAssets.length > 0 && (
        <section className="assetmissing" aria-label="分镜缺失资产">
          <button type="button" className="assetmissing__toggle" aria-expanded={missingOpen} onClick={() => setMissingOpen(value => !value)}>
            <strong>分镜缺失 {missingAssets.length} 个</strong>
            <span>点开定向补抽</span>
            <span>{missingOpen ? '收起' : '展开'}</span>
          </button>
          {missingOpen && (
            <>
              <div className="assetmissing__head">
                <div>
                  <span>勾选后只从{sourceLabel}抽取这些缺失资产。</span>
                </div>
                <div className="assetmissing__actions">
                  <button type="button" className="btn btn--ghost btn--small" disabled={pageBusy} onClick={toggleAllMissing}>
                    {missingSelected.length === missingAssets.length ? '取消全选' : '全选'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary btn--small"
                    disabled={pageBusy || styleDirty || !sourceReady || missingSelected.length === 0}
                    title={
                      !sourceReady
                        ? (sourceState?.reason ?? '这一集还没有原文')
                        : styleDirty
                          ? '请先保存全局风格'
                          : `只从${sourceLabel}抽取勾选的缺失资产`
                    }
                    onClick={() => void extractMissing(missingSelected)}
                  >
                    {busy === 'extract-missing' ? '定向抽取中…' : `定向抽取${missingSelected.length ? ` ${missingSelected.length} 个` : ''}`}
                  </button>
                </div>
              </div>
              <div className="assetmissing__list">
                {missingAssets.map((name) => (
                  <label
                    key={name}
                    className={`assetmissing__item${missingSelected.includes(name) ? ' assetmissing__item--active' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={missingSelected.includes(name)}
                      disabled={pageBusy}
                      onChange={() => toggleMissing(name)}
                    />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
