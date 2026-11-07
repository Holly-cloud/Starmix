import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { AssetDetail, AssetListItem, AssetType } from '../../../shared/contract';
import { Lightbox } from '../components/Lightbox';
import { messageOf } from '../lib/errors';

const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };
const TYPE_ORDER: AssetType[] = ['character', 'scene', 'prop'];

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AssetsView({
  projectId,
  episodeId,
  onOpenSettings,
}: {
  projectId: string;
  episodeId: string;
  onOpenSettings: () => void;
}): JSX.Element {
  const [assets, setAssets] = useState<AssetListItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [versionId, setVersionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<null | 'extract' | 'save' | 'image' | 'gen' | 'prompt'>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [labelDraft, setLabelDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [promptDraft, setPromptDraft] = useState('');
  const [characterImageMode, setCharacterImageMode] = useState<'sheet' | 'portrait'>('sheet');
  const [newType, setNewType] = useState<AssetType>('character');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [broken, setBroken] = useState<string[]>([]);
  // 点缩略图看大图：记下标，关掉时置 null
  const [lightbox, setLightbox] = useState<number | null>(null);

  const fail = (cause: unknown): void => {
    setError(messageOf(cause));
  };

  const loadDetail = useCallback(async (assetId: string) => {
    const next = await window.starmix.getAssetDetail(assetId);
    setDetail(next);
    setNameDraft(next?.name ?? '');
    const fallback = next?.activeVersionId ?? next?.versions[0]?.id ?? '';
    setVersionId((prev) => (next?.versions.some((v) => v.id === prev) ? prev : fallback));
  }, []);

  const refresh = useCallback(
    async (preferId?: string) => {
      const list = await window.starmix.listAssets(projectId);
      setAssets(list);
      const target = preferId ?? selectedId;
      const nextId = list.some((item) => item.id === target) ? target : (list[0]?.id ?? '');
      setSelectedId(nextId);
      if (nextId) await loadDetail(nextId);
      else setDetail(null);
    },
    [loadDetail, projectId, selectedId],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await window.starmix.listAssets(projectId);
        if (cancelled) return;
        setAssets(list);
        const first = list[0]?.id ?? '';
        setSelectedId(first);
        if (first) await loadDetail(first);
      } catch (cause) {
        if (!cancelled) fail(cause);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDetail, projectId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const version = useMemo(
    () => detail?.versions.find((item) => item.id === versionId) ?? null,
    [detail, versionId],
  );

  useEffect(() => {
    setLabelDraft(version?.label ?? '');
    setDescDraft(version?.description ?? '');
    setPromptDraft(version?.genPrompt ?? '');
  }, [version?.id, version?.label, version?.description, version?.genPrompt]);

  const dirty =
    Boolean(version) &&
    (labelDraft !== version?.label ||
      descDraft !== version?.description ||
      promptDraft !== (version?.genPrompt ?? ''));

  const images = useMemo(
    () => (detail?.images ?? []).filter((image) => image.versionId === versionId),
    [detail, versionId],
  );

  const select = async (assetId: string): Promise<void> => {
    setSelectedId(assetId);
    setCreating(false);
    try {
      await loadDetail(assetId);
      setError(null);
    } catch (cause) {
      fail(cause);
    }
  };

  const extract = async (): Promise<void> => {
    setBusy('extract');
    setError(null);
    try {
      const result = await window.starmix.extractAssets(episodeId);
      setToast(
        result.created > 0
          ? `抽取完成：新增 ${result.created} 个资产${result.skipped.length ? `，跳过 ${result.skipped.length} 个` : ''}`
          : `没有新增：${result.skipped[0]?.reason ?? '模型没有识别到新资产'}`,
      );
      await refresh();
    } catch (cause) {
      const message = messageOf(cause);
      setError(message);
    } finally {
      setBusy(null);
    }
  };

  const rename = async (): Promise<void> => {
    if (!detail || nameDraft.trim() === detail.name) return;
    try {
      await window.starmix.renameAsset(detail.id, nameDraft.trim());
      await refresh(detail.id);
    } catch (cause) {
      fail(cause);
      setNameDraft(detail.name);
    }
  };

  const saveVersion = async (): Promise<void> => {
    if (!version) return;
    setBusy('save');
    try {
      await window.starmix.updateAssetVersion(version.id, {
        label: labelDraft,
        description: descDraft,
        genPrompt: promptDraft.trim() ? promptDraft : null,
      });
      await refresh(detail?.id);
      setError(null);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  /**
   * 让模型按当前描述重写一版生图提示词。
   * 结果只填进输入框，不自动保存、也不出图——写得好不好由人判断。
   */
  const regeneratePrompt = async (): Promise<void> => {
    if (!version || busy !== null) return;
    setBusy('prompt');
    setError(null);
    try {
      const text = await window.starmix.regenerateAssetPrompt(version.id);
      setPromptDraft(text);
      setToast('已填入新的生图提示词，可以继续改，改完点保存');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  const toggleLock = async (): Promise<void> => {
    if (!version) return;
    try {
      await window.starmix.updateAssetVersion(version.id, { isLocked: !version.isLocked });
      await refresh(detail?.id);
    } catch (cause) {
      fail(cause);
    }
  };

  const addVersion = async (): Promise<void> => {
    if (!detail) return;
    try {
      const id = await window.starmix.createAssetVersion(detail.id, '');
      await refresh(detail.id);
      setVersionId(id);
    } catch (cause) {
      fail(cause);
    }
  };

  const removeVersion = async (): Promise<void> => {
    if (!version || !detail) return;
    if (!window.confirm(`删除造型「${version.label}」？已挂的参考图会一起删掉。`)) return;
    try {
      await window.starmix.deleteAssetVersion(version.id);
      await refresh(detail.id);
    } catch (cause) {
      fail(cause);
    }
  };

  const removeAsset = async (): Promise<void> => {
    if (!detail) return;
    if (!window.confirm(`删除资产「${detail.name}」？所有造型与参考图都会一起删掉。`)) return;
    try {
      await window.starmix.deleteAsset(detail.id);
      setDetail(null);
      await refresh('');
    } catch (cause) {
      fail(cause);
    }
  };

  const addImage = async (): Promise<void> => {
    if (!version || !detail) return;
    setBusy('image');
    try {
      const added = await window.starmix.addAssetImage(version.id);
      if (added > 0) await refresh(detail.id);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  const generateImage = async (): Promise<void> => {
    if (!version || !detail || busy !== null) return;
    setBusy('gen');
    try {
      await window.starmix.generateAssetImage(version.id, characterImageMode);
      await refresh(detail.id);
      setBroken([]);
      setToast('定妆图已生成');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  const removeImage = async (imageId: string): Promise<void> => {
    if (!detail) return;
    if (!window.confirm('删除这张参考图？文件也会一起删掉。')) return;
    try {
      await window.starmix.removeAssetImage(imageId);
      await refresh(detail.id);
    } catch (cause) {
      fail(cause);
    }
  };

  const makePrimary = async (imageId: string): Promise<void> => {
    if (!detail) return;
    try {
      await window.starmix.setPrimaryAssetImage(imageId);
      await refresh(detail.id);
    } catch (cause) {
      fail(cause);
    }
  };

  const createAsset = async (): Promise<void> => {
    setBusy('save');
    try {
      const id = await window.starmix.createAsset({
        projectId,
        episodeId,
        type: newType,
        name: newName.trim(),
        description: newDesc.trim(),
      });
      setCreating(false);
      setNewName('');
      setNewDesc('');
      await refresh(id);
      setSelectedId(id);
      setError(null);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="view view--fill">
      <div className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">图 · 资产</div>
          <h2>{assets.length > 0 ? `${assets.length} 个资产` : '还没有资产'}</h2>
        </div>
        <div className="view__actions">
          <button type="button" className="btn btn--ghost" onClick={onOpenSettings}>
            配置中心
          </button>
          <button type="button" className="btn" onClick={() => setCreating(true)}>
            新增资产
          </button>
          <button type="button" className="btn btn--primary" disabled={busy !== null} onClick={() => void extract()}>
            {busy === 'extract' ? '抽取中…' : '从剧本抽取'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      <div className="assets">
        <aside className="assetlist">
          {loading ? (
            <div className="placeholder">读取中…</div>
          ) : assets.length === 0 ? (
            <div className="assetlist__empty">
              还没有资产。
              <br />
              点右上角「从剧本抽取」，或手工新增。
            </div>
          ) : (
            TYPE_ORDER.map((type) => {
              const group = assets.filter((item) => item.type === type);
              if (group.length === 0) return null;
              return (
                <div className="assetgroup" key={type}>
                  <div className="assetgroup__label">
                    {TYPE_LABEL[type]}
                    <span>{group.length}</span>
                  </div>
                  {group.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`assetitem${item.id === selectedId ? ' assetitem--active' : ''}`}
                      onClick={() => void select(item.id)}
                    >
                      <span className="assetitem__name">{item.name}</span>
                      <span className="assetitem__meta">
                        {item.versionCount} 造型 · {item.imageCount} 图
                      </span>
                      {item.stale && <span className="assetitem__dot" title="剧本已变，资产需要重抽" />}
                    </button>
                  ))}
                </div>
              );
            })
          )}
        </aside>

        <section className="assetdetail">
          {creating ? (
            <div className="createform">
              <h3 className="createform__title">新增资产</h3>
              <label className="formrow formrow--inline">
                <span>类型</span>
                <select value={newType} onChange={(event) => setNewType(event.target.value as AssetType)}>
                  {TYPE_ORDER.map((type) => (
                    <option key={type} value={type}>
                      {TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="formrow">
                <span>名称</span>
                <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="林深" />
              </label>
              <label className="formrow">
                <span>描述</span>
                <textarea
                  rows={5}
                  value={newDesc}
                  onChange={(event) => setNewDesc(event.target.value)}
                  placeholder="只写画面上看得见的：年龄、服装、随身物件。"
                />
              </label>
              <div className="createform__foot">
                <button type="button" className="btn" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy !== null || !newName.trim() || !newDesc.trim()}
                  onClick={() => void createAsset()}
                >
                  创建
                </button>
              </div>
            </div>
          ) : !detail ? (
            <div className="placeholder">从左侧选一个资产</div>
          ) : (
            <>
              <div className="assethead">
                <input
                  className="assetname"
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onBlur={() => void rename()}
                  spellCheck={false}
                />
                <span className="tag">{TYPE_LABEL[detail.type]}</span>
                {detail.isLocked && <span className="badge badge--done">形象已锁定</span>}
                {detail.stale && <span className="badge badge--stale">剧本已变</span>}
                <button type="button" className="btn btn--ghost assethead__del" onClick={() => void removeAsset()}>
                  删除资产
                </button>
              </div>

              <div className="versionbar">
                {detail.versions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`vchip${item.id === versionId ? ' vchip--active' : ''}`}
                    onClick={() => setVersionId(item.id)}
                  >
                    {item.label}
                    {item.isLocked && <span className="vchip__lock">锁</span>}
                  </button>
                ))}
                <button type="button" className="vchip vchip--add" onClick={() => void addVersion()}>
                  + 新造型
                </button>
              </div>

              {version && (
                <div className="assetedit">
                  <div className="fieldrow">
                    <label className="formrow formrow--inline">
                      <span>造型名</span>
                      <input value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} />
                    </label>
                    <label className="checkline">
                      <input type="checkbox" checked={version.isLocked} onChange={() => void toggleLock()} />
                      锁定形象（改描述不重画图）
                    </label>
                    <button type="button" className="btn btn--ghost btn--small" onClick={() => void removeVersion()}>
                      删除此造型
                    </button>
                  </div>

                  <label className="formrow">
                    <span>描述</span>
                    <textarea rows={5} value={descDraft} onChange={(event) => setDescDraft(event.target.value)} />
                  </label>

                  <label className="formrow">
                    <span>生图提示词</span>
                    <textarea
                      rows={3}
                      value={promptDraft}
                      onChange={(event) => setPromptDraft(event.target.value)}
                      placeholder="英文短语，逗号分隔"
                    />
                  </label>

                  <div className="formrow formrow--act">
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={busy !== null || !version}
                      onClick={() => void regeneratePrompt()}
                    >
                      {busy === 'prompt' ? '重写中…' : '✦ 重新生成'}
                    </button>
                  </div>

                  <div className="assetedit__foot">
                    <span className={dirty ? 'warnline' : 'muted'}>
                      {dirty ? '有未保存的改动' : `当前版本 ${version.contentHash}`}
                    </span>
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={!dirty || busy !== null}
                      onClick={() => void saveVersion()}
                    >
                      {busy === 'save' ? '保存中…' : '保存'}
                    </button>
                  </div>
                </div>
              )}

              <div className="section">
                <div className="section__head">
                  <span>参考图</span>
                  <span className="muted">{images.length} 张 · 这个造型</span>
                </div>
                {detail.type === 'character' && (
                  <div className="assetimage__mode" role="group" aria-label="角色生图模式">
                    <button type="button" className={characterImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'sheet'} onClick={() => setCharacterImageMode('sheet')}>设定板 16:9</button>
                    <button type="button" className={characterImageMode === 'portrait' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'portrait'} onClick={() => setCharacterImageMode('portrait')}>单人像 3:4</button>
                  </div>
                )}
                <div className="images">
                  {images.map((image) => (
                    <figure key={image.id} className={`thumb${image.isPrimary ? ' thumb--primary' : ''}${['sheet', 'prop', 'scene'].includes(image.role) ? ' thumb--wide' : ''}`}>
                      {broken.includes(image.id) ? (
                        <div className="thumb__missing">
                          <span>文件缺失</span>
                          <small>{image.filePath}</small>
                        </div>
                      ) : (
                        <img
                          src={image.url}
                          alt={detail.name}
                          className="thumb__img"
                          onClick={() => setLightbox(images.findIndex((item) => item.id === image.id))}
                          onError={() => setBroken((prev) => (prev.includes(image.id) ? prev : [...prev, image.id]))}
                        />
                      )}
                      <span className="thumb__role">{{ sheet: '设定板', front: '单人像', prop: '道具', scene: '场景' }[image.role] ?? '参考图'}</span>
                      <div className="thumb__tools">
                        <button type="button" onClick={() => void makePrimary(image.id)} title="设为主图">
                          主
                        </button>
                        <button type="button" onClick={() => void removeImage(image.id)} title="删除">
                          删
                        </button>
                      </div>
                    </figure>
                  ))}
                  <button
                    type="button"
                    className="thumb thumb--add thumb--gen"
                    disabled={busy !== null}
                    onClick={() => void generateImage()}
                  >
                    <span>{busy === 'gen' ? '生成中…' : detail.type === 'character' ? `✦ ${characterImageMode === 'sheet' ? '生成设定板' : '生成单人像'}` : '✦ 生成'}</span>
                  </button>
                  <button
                    type="button"
                    className="thumb thumb--add"
                    disabled={busy !== null}
                    onClick={() => void addImage()}
                  >
                    <span>+ 上传</span>
                  </button>
                </div>
                {version && version.staleImages > 0 && (
                  <p className="warnline">{version.staleImages} 张图与当前文字不一致，出图前确认是否复用。</p>
                )}
              </div>

              <div className="provenance">
                {detail.sourceQuote && <blockquote>“{detail.sourceQuote}”</blockquote>}
                <div className="muted">
                  {detail.promptVersion ? `抽取自 ${detail.promptVersion}` : '手工创建'} · 更新于{' '}
                  {formatTime(detail.updatedAt)}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {lightbox !== null && detail && (
        <Lightbox
          images={images}
          index={lightbox}
          title={detail.name}
          onIndex={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
