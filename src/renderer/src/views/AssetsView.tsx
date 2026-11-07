import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { AssetDetail, AssetListItem, AssetType, AssetImagePreview, ProjectAssetStyle, AssetPromptDraft } from '../../../shared/contract';
import { normalizeAssetStyle, ASSET_STYLE_PRESETS } from '../../../shared/asset-style.mjs';
import { AssetPromptDraftDialog } from '../components/AssetPromptDraftDialog';
import { AssetStyleEditor } from '../components/AssetStyleEditor';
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
  const [busy, setBusy] = useState<null | 'extract' | 'save' | 'image' | 'gen' | 'prompt' | 'style' | 'preview'>(null);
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
  const [styleState, setStyleState] = useState<ProjectAssetStyle | null>(null);
  const [styleDraft, setStyleDraft] = useState(() => normalizeAssetStyle());
  const [styleOpen, setStyleOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState<AssetImagePreview | null>(null);
  const [promptPreparation, setPromptPreparation] = useState<AssetPromptDraft | null>(null);
  const [allowDesignDetails, setAllowDesignDetails] = useState(false);
  const [promptSourceFingerprint, setPromptSourceFingerprint] = useState<string | null>(null);
  const editorState = useRef({ projectId, versionId, labelDraft, descDraft, promptDraft });
  editorState.current = { projectId, versionId, labelDraft, descDraft, promptDraft };
  const styleDirty = Boolean(styleState) && JSON.stringify(styleDraft) !== JSON.stringify(styleState?.profile);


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
        const [list, style] = await Promise.all([window.starmix.listAssets(projectId), window.starmix.getProjectAssetStyle(projectId)]);
        if (cancelled) return;
        setAssets(list);
        setStyleState(style);
        setStyleDraft(style.profile);
        setStyleOpen(!style.configured);
        setImagePreview(null);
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
    setPromptPreparation(null);
    setPromptSourceFingerprint(null);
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
        ...(promptSourceFingerprint ? { promptSourceFingerprint } : {}),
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
   * 结合已保存描述、原文和同类资产生成可核对的视觉细节草稿。
   * 草稿经用户编辑、逐项选择并应用后才进入编辑框，另行保存后用于生图。
   */
  const regeneratePrompt = async (): Promise<void> => {
    if (!version || busy !== null) return;
    if (dirty || styleDirty) { setError('请先保存造型文字与全局风格，再重新生成提示词'); return; }
    setBusy('prompt');
    setError(null);
    try {
      const before = { ...editorState.current };
      const draft = await window.starmix.prepareAssetPromptDraft(version.id, allowDesignDetails);
      if (JSON.stringify(before) !== JSON.stringify(editorState.current)) {
        setError('生成期间切换了资产或修改了文字，已保留当前编辑；请重新展开视觉细节');
        return;
      }
      setPromptPreparation(draft);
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

  const saveStyle = async (): Promise<void> => {
    if (!styleState || busy !== null) return;
    setBusy('style');
    setError(null);
    try {
      const next = await window.starmix.updateProjectAssetStyle(projectId, styleDraft, styleState.hash);
      setStyleState(next);
      setStyleDraft(next.profile);
      setImagePreview(null);
      await refresh(detail?.id);
      setToast('已保存项目全局风格，现有图片的风格状态已更新');
    } catch (cause) { fail(cause); } finally { setBusy(null); }
  };

  const previewImage = async (): Promise<void> => {
    if (!version || !detail || busy !== null) return;
    if (dirty || styleDirty) { setError('请先保存造型文字与全局风格，再预览生成'); return; }
    setBusy('preview');
    setError(null);
    try { setImagePreview(await window.starmix.previewAssetImage(version.id, characterImageMode)); }
    catch (cause) { fail(cause); } finally { setBusy(null); }
  };

  const generateImage = async (): Promise<void> => {
    if (!imagePreview || !detail || busy !== null) return;
    const preview = imagePreview;
    setBusy('gen');
    setError(null);
    try {
      await window.starmix.generateAssetImage(preview.versionId, preview.mode, preview.fingerprint);
      setImagePreview(null);
      await refresh(detail.id);
      setBroken([]);
      setToast('参考图已按项目全局风格生成');
    } catch (cause) {
      setImagePreview(null);
      fail(cause);
    } finally { setBusy(null); }
  };

  const confirmImageStyle = async (imageId: string): Promise<void> => {
    if (!styleState || busy !== null || styleDirty) return;
    setBusy('image');
    setError(null);
    try {
      await window.starmix.confirmAssetImageStyle(imageId, styleState.hash);
      await refresh(detail?.id);
      setToast('已记录人工风格核对');
    } catch (cause) { fail(cause); } finally { setBusy(null); }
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
          <button type="button" className="btn btn--primary" disabled={busy !== null || styleDirty} onClick={() => void extract()}>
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

      <div className="assetstyle">
        <button type="button" className="assetstyle__toggle" aria-expanded={styleOpen} onClick={() => setStyleOpen(value => !value)}>
          <strong>项目全局风格</strong>
          <span>{styleState ? ASSET_STYLE_PRESETS.find(item => item.id === styleState.profile.medium)?.label : '读取中…'} · 角色 / 道具 / 场景共用{styleDirty ? ' · 有未保存修改' : ''}</span>
          <span>{styleOpen ? '收起' : '编辑'}</span>
        </button>
        {styleOpen && styleState && <div className="assetstyle__body">
          <p className="muted">依据剧情设定统一画风。资产文字中明确的身份、服装、材质和空间事实优先；风格改动后，已有参考图需重新核对。</p>
          <AssetStyleEditor value={styleDraft} onChange={setStyleDraft} disabled={busy !== null} />
          <div className="assetstyle__actions">
            <button type="button" className="btn" disabled={busy !== null} onClick={() => { setStyleDraft(styleState.profile); setError(null); }}>撤销未保存修改</button>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => {
              void window.starmix.getProjectAssetStyle(projectId).then(async next => { setStyleState(next); setStyleDraft(next.profile); setImagePreview(null); await refresh(detail?.id); }).catch(fail);
            }}>重新载入风格</button>
            <button type="button" className="btn btn--primary" disabled={!styleDirty || busy !== null} onClick={() => void saveStyle()}>{busy === 'style' ? '保存中…' : '保存全局风格'}</button>
          </div>
        </div>}
        {!styleState?.configured && <p className="warnline assetstyle__notice">请先确定项目画风，再生成参考图。</p>}
      </div>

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
                    <textarea aria-label="资产描述" rows={5} value={descDraft} onChange={(event) => setDescDraft(event.target.value)} />
                  </label>

                  <label className="formrow">
                    <span>生图提示词</span>
                    <textarea
                      rows={3}
                      aria-label="生图提示词"
                      value={promptDraft}
                      onChange={(event) => setPromptDraft(event.target.value)}
                      placeholder="写清轮廓、结构、材质与辨识点，可按视觉维度分段描述"
                    />
                  </label>

                  <p className="muted">写清这个资产的轮廓、结构、材质和辨识点。全局画风统一追加；可结合原文和同类资产对照展开细节。</p>
                  <label className="checkline"><input type="checkbox" aria-label="允许提出美术补全建议" disabled={busy !== null} checked={allowDesignDetails} onChange={e => setAllowDesignDetails(e.target.checked)} />允许提出美术补全建议（逐项确认后采用）</label>
                  <div className="formrow formrow--act">
                    <button
                      type="button"
                      className="btn btn--small"
                      disabled={busy !== null || !version || dirty || styleDirty}
                      title={dirty || styleDirty ? '请先保存修改' : '结合原文依据与同类资产展开专属视觉细节'}
                      onClick={() => void regeneratePrompt()}
                    >
                      {busy === 'prompt' ? '展开中…' : '✦ 展开视觉细节'}
                    </button>
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy !== null || promptDraft === (version.genPrompt ?? '')} onClick={() => { setPromptDraft(version.genPrompt ?? ''); setPromptSourceFingerprint(null); setError(null); }}>撤销提示词修改</button>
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
                    <figure key={image.id} className={`thumb${image.stale ? ' thumb--stale' : ''}${image.isPrimary ? ' thumb--primary' : ''}${['sheet', 'prop', 'scene'].includes(image.role) ? ' thumb--wide' : ''}`}>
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
                      {(image.styleStatus === 'unverified' || image.styleStatus === 'changed') && <span className="thumb__style">{image.styleStatus === 'unverified' ? '风格待核对' : '全局风格已变'}</span>}
                      <div className="thumb__tools">
                        {(image.styleStatus === 'unverified' || image.styleStatus === 'changed') && <button type="button" disabled={busy !== null || styleDirty} onClick={() => void confirmImageStyle(image.id)} title="查看大图核对后，确认符合当前全局风格">确认风格</button>}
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
                    disabled={busy !== null || dirty || styleDirty || !styleState?.configured}
                    title={dirty || styleDirty ? '请先保存修改' : '查看实际提交提示词后确认生成'}
                    onClick={() => void previewImage()}
                  >
                    <span>{busy === 'gen' ? '生成中…' : busy === 'preview' ? '准备预览…' : detail.type === 'character' ? `✦ ${characterImageMode === 'sheet' ? '预览设定板' : '预览单人像'}` : '✦ 预览生成'}</span>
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
                  <p className="warnline">{version.staleImages} 张图的文字或风格需要复核，复用前请查看大图确认。</p>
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

      {promptPreparation && <AssetPromptDraftDialog key={promptPreparation.sourceFingerprint} draft={promptPreparation} onClose={() => setPromptPreparation(null)} onApply={(text, fingerprint) => {
        if (promptPreparation.versionId !== versionId) { setPromptPreparation(null); return; }
        setPromptDraft(text);
        setPromptSourceFingerprint(fingerprint);
        setPromptPreparation(null);
        setToast('已应用视觉细节草稿，可继续编辑；保存后才用于生成');
      }} />}

      {imagePreview && <div className="overlay" role="presentation">
        <section className="dialog dialog--asset-preview" role="dialog" aria-modal="true" aria-label="资产生成预览">
          <div className="dialog__head"><h3 className="dialog__title">资产生成预览</h3></div>
          <div className="dialog__body">
            <p className="dialog__note">{detail?.name} · {imagePreview.aspectRatio} · {ASSET_STYLE_PRESETS.find(item => item.id === imagePreview.style.profile.medium)?.label}</p>
            <p className="dialog__note">以下是实际提交给图像服务的完整提示词。需要调整时，返回编辑资产描述、生图提示词或全局风格，保存后重新预览。</p>
            {imagePreview.filteredStyleHints.length > 0 && <p className="dialog__note">已忽略旧提示词中的通用画风词：{imagePreview.filteredStyleHints.join('、')}。统一使用项目画风。</p>}
            <label className="formrow"><span>实际提交提示词</span><textarea aria-label="实际提交提示词" readOnly rows={17} value={imagePreview.prompt} /></label>
          </div>
          <div className="dialog__foot">
            <button type="button" className="btn" disabled={busy !== null} onClick={() => setImagePreview(null)}>返回编辑</button>
            <button type="button" className="btn btn--primary" disabled={busy !== null} onClick={() => void generateImage()}>{busy === 'gen' ? '生成中…' : '确认生成'}</button>
          </div>
        </section>
      </div>}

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
