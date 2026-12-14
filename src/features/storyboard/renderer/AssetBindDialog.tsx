import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type {
  AssetType,
  AssetVersionOption,
  SegmentDetail,
  ShotAssetRole,
  ShotView,
} from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };

function roleOf(type: AssetType): ShotAssetRole {
  return type === 'character' ? 'subject' : type === 'prop' ? 'prop' : 'scene';
}

interface Group {
  assetId: string;
  assetName: string;
  assetType: AssetType;
  versions: AssetVersionOption[];
}

export function AssetBindDialog({
  projectId,
  shot,
  onClose,
  onSaved,
}: {
  projectId: string;
  shot: ShotView;
  onClose: () => void;
  onSaved: (detail: SegmentDetail) => void;
}): JSX.Element {
  const [options, setOptions] = useState<AssetVersionOption[]>([]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const item of shot.assets) initial[item.assetId] = item.versionId;
    setPicked(initial);
    void window.starmix
      .listAssetVersions(projectId)
      .then(setOptions)
      .catch((cause: unknown) => setError(messageOf(cause)));
  }, [projectId, shot]);

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const option of options) {
      const group = map.get(option.assetId);
      if (group) group.versions.push(option);
      else
        map.set(option.assetId, {
          assetId: option.assetId,
          assetName: option.assetName,
          assetType: option.assetType,
          versions: [option],
        });
    }
    return [...map.values()];
  }, [options]);

  const selectedCount = Object.keys(picked).length;

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const assets = groups
        .filter((group) => picked[group.assetId])
        .map((group) => ({ versionId: picked[group.assetId], role: roleOf(group.assetType) }));
      const detail = await window.starmix.setShotAssets(shot.id, assets);
      onSaved(detail);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="绑定资产">
      <div className="dialog dialog--wide">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">第 {String(shot.seq).padStart(2, '0')} 镜</div>
            <h2 className="dialog__title">绑定资产</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            关闭
          </button>
        </header>

        <div className="dialog__body">
          {error && (
            <div className="alert">
              <strong>操作失败</strong>
              <span>{error}</span>
            </div>
          )}

          {groups.length === 0 ? (
            <div className="placeholder">项目里还没有资产</div>
          ) : (
            <div className="bindlist">
              {groups.map((group) => {
                const on = Boolean(picked[group.assetId]);
                return (
                  <div className={`bindrow${on ? ' bindrow--on' : ''}`} key={group.assetId}>
                    <label className="bindrow__check">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(event) => {
                          setPicked((prev) => {
                            const next = { ...prev };
                            if (event.target.checked) next[group.assetId] = group.versions[0]?.versionId ?? '';
                            else delete next[group.assetId];
                            return next;
                          });
                        }}
                      />
                      <span className="bindrow__name">{group.assetName}</span>
                    </label>
                    <span className="tag">{TYPE_LABEL[group.assetType]}</span>
                    {group.versions.length > 1 ? (
                      <select
                        className="bindrow__version"
                        value={picked[group.assetId] ?? ''}
                        disabled={!on}
                        onChange={(event) =>
                          setPicked((prev) => ({ ...prev, [group.assetId]: event.target.value }))
                        }
                      >
                        {group.versions.map((version) => (
                          <option key={version.versionId} value={version.versionId}>
                            {version.versionLabel}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="bindrow__label">{group.versions[0]?.versionLabel}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className="dialog__foot">
          <span className="shotcount">已选 {selectedCount} 个</span>
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || groups.length === 0}
              onClick={() => void save()}
            >
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
