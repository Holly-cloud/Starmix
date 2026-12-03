import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  AssetDetail,
  AssetExtractionApplyResult,
  AssetExtractionPreview,
  AssetListItem,
  AssetType,
  AssetImagePreview,
  AssetSourceState,
  ProjectAssetStyle,
  AssetPromptDraft,
  SplitEngineId,
} from '../../../platform/contract';
import { normalizeAssetStyle, ASSET_STYLE_PRESETS } from '../generate/main/style-core.mjs';
import type { CharacterImageMode } from '../contract';
import { AssetExtractionDialog } from '../extract/renderer/AssetExtractionDialog';
import { AssetPromptDraftDialog } from '../generate/renderer/AssetPromptDraftDialog';
import { AssetStyleEditor } from '../generate/renderer/AssetStyleEditor';
import { Lightbox } from './Lightbox';
import { ConfirmDialog } from '../../../renderer/src/components/ConfirmDialog';
import { messageOf } from '../../../renderer/src/lib/errors';

const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };
const TYPE_ORDER: AssetType[] = ['character', 'scene', 'prop'];
const ROLE_LABEL: Record<string, string> = {
  sheet: '设定板',
  front: '单人像',
  group: '群像',
  prop: '道具',
  scene: '场景',
};
type DetailPanel = 'text' | 'note' | 'alias' | 'brief' | 'source';

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AssetWorkspace({
  projectId,
  episodeId,
  splitEngine,
  onOpenSettings,
  onOpenScript,
}: {
  projectId: string;
  episodeId: string;
  splitEngine: SplitEngineId;
  onOpenSettings: () => void;
  /** 两份稿子都空时，跳到「文」页补原文 */
  onOpenScript: () => void;
}): JSX.Element {
  const [assets, setAssets] = useState<AssetListItem[]>([]);
  const [sourceState, setSourceState] = useState<AssetSourceState | null>(null);
  const [missingAssets, setMissingAssets] = useState<string[]>([]);
  const [missingSelected, setMissingSelected] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [versionId, setVersionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<null | 'extract' | 'extract-missing' | 'save' | 'image' | 'gen' | 'prompt' | 'style' | 'preview' | 'brief'>(null);
  const [extractionPreview, setExtractionPreview] = useState<AssetExtractionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** 统一确认弹窗；用 Promise 承接，保留删除流程原有的 await 顺序。 */
  const [confirmAsk, setConfirmAsk] = useState<null | {
    title: string;
    message: string;
    confirmLabel: string;
    resolve: (ok: boolean) => void;
  }>(null);
  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [labelDraft, setLabelDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [settingNoteDraft, setSettingNoteDraft] = useState('');
  const [aliasDraft, setAliasDraft] = useState('');
  /** 正在编辑形象描述的那张图 */
  const [briefTarget, setBriefTarget] = useState<string | null>(null);
  const [briefDraft, setBriefDraft] = useState('');
  const [promptDraft, setPromptDraft] = useState('');
  const [characterImageMode, setCharacterImageMode] = useState<CharacterImageMode>('sheet');
  const [newType, setNewType] = useState<AssetType>('character');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newIsGroup, setNewIsGroup] = useState(false);
  const [broken, setBroken] = useState<string[]>([]);
  const [brokenCovers, setBrokenCovers] = useState<string[]>([]);
  // 点缩略图看大图：记下标，关掉时置 null
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [styleState, setStyleState] = useState<ProjectAssetStyle | null>(null);
  const [styleDraft, setStyleDraft] = useState(() => normalizeAssetStyle());
  const [styleOpen, setStyleOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState<AssetImagePreview | null>(null);
  const [promptPreparation, setPromptPreparation] = useState<AssetPromptDraft | null>(null);
  const [allowDesignDetails, setAllowDesignDetails] = useState(false);
  const [promptSourceFingerprint, setPromptSourceFingerprint] = useState<string | null>(null);
  const [showAllCandidates, setShowAllCandidates] = useState(true);
  /** 中间大图当前展示的候选图 */
  const [stageImageId, setStageImageId] = useState('');
  /** 右侧折叠面板：同时只展开一个，避免详情页出现上下滚动 */
  const [openPanel, setOpenPanel] = useState<DetailPanel | null>(null);
  const [missingOpen, setMissingOpen] = useState(false);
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

  const loadMissing = useCallback(async () => {
    const list = await window.starmix.listMissingAssets(episodeId);
    setMissingAssets(list);
    setMissingSelected((prev) => prev.filter((name) => list.includes(name)));
  }, [episodeId]);

  const refresh = useCallback(
    async (preferId?: string) => {
      const [list] = await Promise.all([window.starmix.listAssets(projectId), loadMissing()]);
      setAssets(list);
      const target = preferId ?? selectedId;
      const nextId = list.some((item) => item.id === target) ? target : (list[0]?.id ?? '');
      setSelectedId(nextId);
      if (nextId) await loadDetail(nextId);
      else setDetail(null);
    },
    [loadDetail, loadMissing, projectId, selectedId],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [list, style, missing, source] = await Promise.all([
          window.starmix.listAssets(projectId),
          window.starmix.getProjectAssetStyle(projectId),
          window.starmix.listMissingAssets(episodeId),
          window.starmix.getAssetSourceState(episodeId, splitEngine),
        ]);
        if (cancelled) return;
        setAssets(list);
        setSourceState(source);
        setMissingAssets(missing);
        setMissingSelected([]);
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
  }, [episodeId, loadDetail, projectId, splitEngine]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const version = useMemo(
    () => detail?.versions.find((item) => item.id === versionId) ?? null,
    [detail, versionId],
  );

  // 群像角色默认看群像图；普通角色仍从设定板开始。
  useEffect(() => {
    setCharacterImageMode(detail?.type === 'character' && detail.isGroup ? 'group' : 'sheet');
  }, [detail?.id, detail?.type, detail?.isGroup]);

  useEffect(() => {
    setLabelDraft(version?.label ?? '');
    setDescDraft(version?.description ?? '');
    setPromptDraft(version?.genPrompt ?? '');
    setPromptPreparation(null);
    setPromptSourceFingerprint(null);
  }, [version?.id, version?.label, version?.description, version?.genPrompt]);

  useEffect(() => {
    setSettingNoteDraft(detail?.settingNote ?? '');
  }, [detail?.id, detail?.settingNote]);

  // 换资产时把描述目标挪到主图；同一资产内刷新（生成完成）保留用户选的那张
  useEffect(() => {
    const primary = detail?.images.find((image) => image.isPrimary) ?? detail?.images[0];
    setBriefTarget(primary?.id ?? null);
  }, [detail?.id]);

  const briefImage = useMemo(
    () => (detail?.images ?? []).find((image) => image.id === briefTarget) ?? null,
    [detail, briefTarget],
  );

  useEffect(() => {
    setBriefDraft(briefImage?.brief ?? '');
  }, [briefImage?.id, briefImage?.brief]);

  const dirty =
    Boolean(version) &&
    (labelDraft !== version?.label ||
      descDraft !== version?.description ||
      promptDraft !== (version?.genPrompt ?? ''));

  const versionImages = useMemo(
    () => (detail?.images ?? []).filter((image) => image.versionId === versionId),
    [detail, versionId],
  );
  const images = showAllCandidates ? (detail?.images ?? []) : versionImages;
  // 主图优先：当前选中的候选图 → 主图 → 第一张
  const stageImage = useMemo(
    () => images.find((image) => image.id === stageImageId) ?? images.find((image) => image.isPrimary) ?? images[0] ?? null,
    [images, stageImageId],
  );
  const pendingImageCount = useMemo(() => assets.filter((item) => item.imageCount === 0).length, [assets]);

  const select = async (assetId: string): Promise<void> => {
    setSelectedId(assetId);
    setCreating(false);
    setOpenPanel(null);
    try {
      await loadDetail(assetId);
      setError(null);
    } catch (cause) {
      fail(cause);
    }
  };

  const summarizeExtraction = (result: AssetExtractionApplyResult): string => {
    const parts = [`新增 ${result.created}`];
    if (result.removed > 0) parts.push(`删除 ${result.removed}`);
    if (result.kept > 0) parts.push(`保留 ${result.kept}`);
    if (result.skipped.length > 0) parts.push(`跳过 ${result.skipped.length}`);
    return `提取完成：${parts.join(' · ')}`;
  };

  const extraction = async (): Promise<void> => {
    setBusy('extract');
    setError(null);
    try {
      const preview = await window.starmix.previewAssetExtraction(episodeId, splitEngine);
      if (preview.candidates.length === 0) {
        setToast('本次没有提取到可用资产，资产库未改变');
        return;
      }
      if (preview.existing.length === 0) {
        const result = await window.starmix.applyAssetExtraction(preview.token, []);
        setToast(summarizeExtraction(result));
        await refresh();
        return;
      }
      setExtractionPreview(preview);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const extractMissing = async (targets: string[]): Promise<void> => {
    setBusy('extract-missing');
    setError(null);
    try {
      const result = await window.starmix.extractAssets(episodeId, targets, splitEngine);
      const unmatched = result.unmatched ?? [];
      setToast(
        result.created > 0
          ? `定向抽取完成：新增 ${result.created} 个${unmatched.length ? `；未抽到 ${unmatched.join('、')}` : ''}`
          : `定向抽取没有新增：未抽到 ${unmatched.join('、') || '名单里的资产'}`,
      );
      await refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggleMissing = (name: string): void => {
    setMissingSelected((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]));
  };

  const toggleAllMissing = (): void => {
    setMissingSelected((prev) => (prev.length === missingAssets.length ? [] : [...missingAssets]));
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

  /** 资产级说明：只在生成形象描述时交给模型，不参与内容指纹，不把图标黄 */
  const saveSettingNote = async (): Promise<void> => {
    if (!detail || settingNoteDraft.trim() === detail.settingNote) return;
    try {
      await window.starmix.saveAssetSettingNote(detail.id, settingNoteDraft);
      setDetail((prev) => (prev ? { ...prev, settingNote: settingNoteDraft.trim() } : prev));
      setToast('用户补充设定已保存');
    } catch (cause) {
      fail(cause);
      setSettingNoteDraft(detail.settingNote);
    }
  };

  const addAlias = async (): Promise<void> => {
    const alias = aliasDraft.trim();
    if (!detail || !alias || busy !== null) return;
    try {
      await window.starmix.addAssetAlias(detail.id, alias);
      setAliasDraft('');
      await refresh(detail.id);
      setToast('别名已添加');
    } catch (cause) {
      fail(cause);
    }
  };

  const removeAlias = async (alias: string): Promise<void> => {
    if (!detail || busy !== null) return;
    try {
      await window.starmix.removeAssetAlias(detail.id, alias);
      await refresh(detail.id);
      setToast('别名已删除');
    } catch (cause) {
      fail(cause);
    }
  };

  /** 让模型看一眼这张图，写一句外形描述并绑定在图上 */
  const generateBrief = async (imageId: string): Promise<void> => {
    if (busy !== null) return;
    setBusy('brief');
    setError(null);
    setBriefTarget(imageId);
    try {
      const text = await window.starmix.generateAssetBrief(imageId);
      setDetail((prev) =>
        prev ? { ...prev, images: prev.images.map((image) => (image.id === imageId ? { ...image, brief: text } : image)) } : prev,
      );
      setToast('已按这张图写好形象描述');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  const saveBrief = async (): Promise<void> => {
    if (!briefImage || briefDraft.trim() === briefImage.brief) return;
    try {
      await window.starmix.saveAssetBrief(briefImage.id, briefDraft);
      setDetail((prev) =>
        prev ? { ...prev, images: prev.images.map((image) => (image.id === briefImage.id ? { ...image, brief: briefDraft.trim() } : image)) } : prev,
      );
      setToast('形象描述已保存');
    } catch (cause) {
      fail(cause);
      setBriefDraft(briefImage.brief);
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

  const askConfirm = (options: { title: string; message: string; confirmLabel: string }): Promise<boolean> =>
    new Promise((resolve) => setConfirmAsk({ ...options, resolve }));

  const removeVersion = async (): Promise<void> => {
    if (!version || !detail) return;
    if (!(await askConfirm({
      title: '删除造型',
      message: `删除造型「${version.label}」？已挂的参考图会一起删掉。`,
      confirmLabel: '删除造型',
    }))) return;
    try {
      await window.starmix.deleteAssetVersion(version.id);
      await refresh(detail.id);
    } catch (cause) {
      fail(cause);
    }
  };

  const removeAsset = async (): Promise<void> => {
    if (!detail) return;
    if (!(await askConfirm({
      title: '删除资产',
      message: `删除资产「${detail.name}」？所有造型与参考图都会一起删掉。`,
      confirmLabel: '删除资产',
    }))) return;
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
    // 确认后立刻收起预览，让用户回到主图台看生成状态与光晕
    setImagePreview(null);
    try {
      await window.starmix.generateAssetImage(preview.versionId, preview.mode, preview.fingerprint);
      await refresh(detail.id);
      setBroken([]);
      setToast('参考图已按项目全局风格生成');
    } catch (cause) {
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
    if (!(await askConfirm({
      title: '删除参考图',
      message: '删除这张参考图？文件也会一起删掉。',
      confirmLabel: '删除参考图',
    }))) return;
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
        isGroup: newType === 'character' ? newIsGroup : false,
      });
      setCreating(false);
      setNewName('');
      setNewDesc('');
      setNewIsGroup(false);
      await refresh(id);
      setSelectedId(id);
      setError(null);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
  };

  const openBrief = (imageId: string): void => {
    setBriefTarget(imageId);
    setOpenPanel('brief');
  };

  const togglePanel = (panel: DetailPanel): void => {
    setOpenPanel((value) => (value === panel ? null : panel));
  };

  const sourceReady = sourceState?.ready === true;
  const sourceLabel = sourceState?.label ?? '原文';

  return (
    <div className="view view--fill assetsview">
      <div className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">图 · 资产</div>
          <h2>{assets.length > 0 ? `${assets.length} 个资产` : '还没有资产'}</h2>
          <div className="assetstats" aria-label="资产统计">
            <span>待生图 {pendingImageCount}</span>
            {sourceState && <span>依据 {sourceLabel}</span>}
          </div>
        </div>
        <div className="view__actions">
          <button type="button" className="btn btn--ghost" onClick={onOpenSettings}>
            配置中心
          </button>
          <button type="button" className="btn" onClick={() => setCreating(true)}>
            新增资产
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy !== null || styleDirty || !sourceReady}
            title={
              !sourceReady
                ? (sourceState?.reason ?? '这一集还没有原文')
                : assets.length > 0
                  ? '再次提取会覆盖资产库，覆盖前可选择保留哪些现有资产'
                  : `首次提取会把${sourceLabel}里的资产写入资产库`
            }
            onClick={() => void extraction()}
          >
            {busy === 'extract'
              ? assets.length > 0 ? '再次提取中…' : '首次提取中…'
              : assets.length > 0 ? '再次提取' : '首次提取'}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {!loading && sourceState && !sourceState.ready && (
        <div className="alert alert--warn">
          <strong>还没有原文</strong>
          <span>{sourceState.reason ?? '先到「文」里导入或编写原文，再从这里提取资产。'}</span>
          <button type="button" className="btn btn--small" onClick={onOpenScript}>
            去「文」补原文
          </button>
        </div>
      )}

      <div className="assetbars">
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
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy !== null} onClick={toggleAllMissing}>
                      {missingSelected.length === missingAssets.length ? '取消全选' : '全选'}
                    </button>
                    <button
                      type="button"
                      className="btn btn--primary btn--small"
                      disabled={busy !== null || styleDirty || !sourceReady || missingSelected.length === 0}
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
                        disabled={busy !== null}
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

      <div className="assets">
        <aside className="assetlist" aria-label="资产分类">
          {loading ? (
            <div className="placeholder">读取中…</div>
          ) : assets.length === 0 ? (
            <div className="assetlist__empty">
              还没有资产。
              <br />
              点右上角「首次提取」，或手工新增。
            </div>
          ) : (
            TYPE_ORDER.map((type) => {
              const group = assets.filter((item) => item.type === type);
              if (group.length === 0) return null;
              return (
                <section className="assetgroup" key={type}>
                  <div className="assetgroup__label">
                    <span>{TYPE_LABEL[type]}</span>
                    <span>{group.length}</span>
                  </div>
                  <div className="assetgroup__grid">
                    {group.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`assetitem${item.id === selectedId ? ' assetitem--active' : ''}`}
                        onClick={() => void select(item.id)}
                      >
                        <span className="assetitem__cover">
                          {item.coverUrl && !brokenCovers.includes(item.id) ? (
                            <img
                              src={item.coverUrl}
                              alt=""
                              loading="lazy"
                              onError={() => setBrokenCovers((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]))}
                            />
                          ) : (
                            <span className="assetitem__ph">{TYPE_LABEL[type].charAt(0)}</span>
                          )}
                          {item.isGroup && <span className="assetitem__flag">群像</span>}
                          {item.stale && <span className="assetitem__dot" title="剧本已变，资产需要重抽" />}
                        </span>
                        <span className="assetitem__name">{item.name}</span>
                        <span className="assetitem__meta">
                          {item.versionCount} 造型 · {item.imageCount > 0 ? `${item.imageCount} 张候选图` : '待生图'}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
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
                <select value={newType} onChange={(event) => {
                  const next = event.target.value as AssetType;
                  setNewType(next);
                  if (next !== 'character') setNewIsGroup(false);
                }}>
                  {TYPE_ORDER.map((type) => (
                    <option key={type} value={type}>
                      {TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="checkline">
                <input type="checkbox" aria-label="群像角色" checked={newIsGroup} disabled={newType !== 'character'} onChange={(event) => setNewIsGroup(event.target.checked)} />
                群像角色（同一类角色的群体资产）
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
                {detail.isGroup && <span className="badge badge--group">群像角色</span>}
                {detail.isLocked && <span className="badge badge--done">形象已锁定</span>}
                {detail.stale && <span className="badge badge--stale">剧本已变</span>}
                <button type="button" className="btn btn--ghost assethead__del" onClick={() => void removeAsset()}>
                  删除资产
                </button>
              </div>

              <div className="detail__body">
                <div className="detail__main">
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

                  <div className="assetstage glow">
                    <div className="glow__halo" aria-hidden="true" />
                    <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                    <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
                    <div className="assetstage__surface">
                    {stageImage ? (
                      <>
                        {broken.includes(stageImage.id) ? (
                          <div className="assetstage__missing">
                            <span>文件缺失</span>
                            <small>{stageImage.filePath}</small>
                          </div>
                        ) : (
                          <img
                            className="assetstage__img thumb__img"
                            src={stageImage.url}
                            alt={detail.name}
                            onClick={() => {
                              const index = images.findIndex((item) => item.id === stageImage.id);
                              if (index >= 0) setLightbox(index);
                            }}
                            onError={() => setBroken((prev) => (prev.includes(stageImage.id) ? prev : [...prev, stageImage.id]))}
                          />
                        )}
                        <div className="assetstage__badges">
                          <span className="assetstage__tag">{ROLE_LABEL[stageImage.role] ?? '参考图'}</span>
                          {showAllCandidates && <span className="assetstage__tag assetstage__tag--muted">{stageImage.versionLabel}</span>}
                          {(stageImage.styleStatus === 'unverified' || stageImage.styleStatus === 'changed') && (
                            <span className="thumb__style">{stageImage.styleStatus === 'unverified' ? '风格待核对' : '全局风格已变'}</span>
                          )}
                          {stageImage.brief && <span className="assetstage__tag assetstage__tag--on">已写形象描述</span>}
                          {stageImage.stale && <span className="assetstage__tag assetstage__tag--warn">文字已变</span>}
                        </div>
                        <div className="assetstage__tools">
                          {(stageImage.styleStatus === 'unverified' || stageImage.styleStatus === 'changed') && (
                            <button type="button" disabled={busy !== null || styleDirty} onClick={() => void confirmImageStyle(stageImage.id)} title="查看大图核对后，确认符合当前全局风格">
                              确认风格
                            </button>
                          )}
                          <button type="button" className={stageImage.brief ? 'is-on' : ''} onClick={() => openBrief(stageImage.id)}>
                            形象描述
                          </button>
                          {!stageImage.isPrimary && (
                            <button type="button" onClick={() => void makePrimary(stageImage.id)}>
                              设为主图
                            </button>
                          )}
                          <button type="button" onClick={() => void removeImage(stageImage.id)}>
                            删除
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="assetstage__empty">
                        <strong>{showAllCandidates ? '还没有参考图' : '当前造型还没有参考图'}</strong>
                        <span>确认造型文字与全局风格后，生成第一张定妆图。</span>
                        <button
                          type="button"
                          className="btn btn--primary btn--small"
                          disabled={busy !== null || dirty || styleDirty || !styleState?.configured}
                          onClick={() => void previewImage()}
                        >
                          {busy === 'preview' ? '准备预览…' : '✦ 生成第一张'}
                        </button>
                      </div>
                    )}
                    </div>
                  </div>

                  <div className="assetrail">
                    <div className="images assetrail__strip">
                      {images.map((image) => (
                        <button
                          key={image.id}
                          type="button"
                          title={`${image.versionLabel} · ${ROLE_LABEL[image.role] ?? '参考图'}`}
                          className={`thumb assetrail__thumb${image.id === stageImage?.id ? ' assetrail__thumb--active' : ''}${image.stale ? ' thumb--stale' : ''}${image.isPrimary ? ' thumb--primary' : ''}`}
                          onClick={() => setStageImageId(image.id)}
                        >
                          {broken.includes(image.id) ? (
                            <span className="thumb__missing">
                              <span>缺失</span>
                            </span>
                          ) : (
                            <img
                              src={image.url}
                              alt={detail.name}
                              className="thumb__img"
                              onError={() => setBroken((prev) => (prev.includes(image.id) ? prev : [...prev, image.id]))}
                            />
                          )}
                          {image.isPrimary && <span className="assetrail__primary">主</span>}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="thumb thumb--add thumb--gen"
                        disabled={busy !== null || dirty || styleDirty || !styleState?.configured}
                        title={dirty || styleDirty ? '请先保存修改' : '查看实际提交提示词后确认生成'}
                        onClick={() => void previewImage()}
                      >
                        <span>{busy === 'gen' ? '生成中…' : busy === 'preview' ? '准备预览…' : detail.type === 'character' ? `✦ ${characterImageMode === 'sheet' ? '预览设定板' : characterImageMode === 'portrait' ? '预览单人像' : '预览群像'}` : '✦ 预览生成'}</span>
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
                    <div className="assetrailbar">
                      <span className="muted">
                        {images.length} 张 · {showAllCandidates ? '全部造型' : `当前造型 ${version?.label ?? ''}`}
                      </span>
                      <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowAllCandidates((value) => !value)}>
                        {showAllCandidates ? '只看当前造型' : '查看全部候选图'}
                      </button>
                      {detail.type === 'character' && (
                        <div className="assetimage__mode" role="group" aria-label="角色生图模式">
                          <button type="button" className={characterImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'sheet'} onClick={() => setCharacterImageMode('sheet')}>设定板 16:9</button>
                          <button type="button" className={characterImageMode === 'portrait' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'portrait'} onClick={() => setCharacterImageMode('portrait')}>单人像 3:4</button>
                          <button type="button" className={characterImageMode === 'group' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'group'} onClick={() => setCharacterImageMode('group')}>群像 16:9</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <aside className="detail__side">
                  <section className={`assetpanel${openPanel === 'text' ? ' assetpanel--open' : ''}`}>
                    <button type="button" className="assetpanel__head" aria-expanded={openPanel === 'text'} onClick={() => togglePanel('text')}>
                      <span className="assetpanel__title">造型与文字</span>
                      <span className="assetpanel__meta">
                        {version?.label ?? '—'}
                        {dirty && <em className="assetpanel__dirty">有未保存的改动</em>}
                      </span>
                      <span className="assetpanel__chev">{openPanel === 'text' ? '收起' : '展开'}</span>
                    </button>
                    <div className="assetpanel__body">
                      {version && (
                        <div className="assetedit">
                          <div className="fieldrow">
                            <label className="formrow formrow--inline">
                              <span>造型名</span>
                              <input value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} />
                            </label>
                            <label className="checkline" title="改描述不重画图">
                              <input type="checkbox" checked={version.isLocked} onChange={() => void toggleLock()} />
                              锁定
                            </label>
                            <button type="button" className="btn btn--ghost btn--small" title="删除此造型" onClick={() => void removeVersion()}>
                              删
                            </button>
                          </div>

                          <label className="formrow">
                            <span>描述</span>
                            <textarea aria-label="资产描述" rows={3} value={descDraft} onChange={(event) => setDescDraft(event.target.value)} />
                          </label>

                          <label className="formrow">
                            <span>生图提示词</span>
                            <textarea
                              rows={2}
                              aria-label="生图提示词"
                              value={promptDraft}
                              onChange={(event) => setPromptDraft(event.target.value)}
                              placeholder="写清轮廓、结构、材质与辨识点，可按视觉维度分段描述"
                            />
                          </label>

                          <div className="formrow formrow--act assetedit__act">
                            <label className="checkline" title="模型可提出美术补全建议，逐项确认后采用">
                              <input type="checkbox" aria-label="允许提出美术补全建议" disabled={busy !== null} checked={allowDesignDetails} onChange={e => setAllowDesignDetails(e.target.checked)} />
                              允许美术补全
                            </label>
                            <button
                              type="button"
                              className="btn btn--small"
                              disabled={busy !== null || !version || dirty || styleDirty}
                              title={dirty || styleDirty ? '请先保存修改' : '结合原文依据与同类资产展开专属视觉细节'}
                              onClick={() => void regeneratePrompt()}
                            >
                              {busy === 'prompt' ? '展开中…' : '✦ 展开视觉细节'}
                            </button>
                          </div>

                          <div className="assetedit__foot">
                            <span className={dirty ? 'warnline' : 'muted'}>
                              {dirty ? '有未保存的改动' : `当前版本 ${version.contentHash}`}
                            </span>
                            <div className="assetedit__footact">
                              <button type="button" className="btn btn--ghost btn--small" disabled={busy !== null || promptDraft === (version.genPrompt ?? '')} onClick={() => { setPromptDraft(version.genPrompt ?? ''); setPromptSourceFingerprint(null); setError(null); }}>撤销提示词修改</button>
                              <button
                                type="button"
                                className="btn btn--primary btn--small"
                                disabled={!dirty || busy !== null}
                                onClick={() => void saveVersion()}
                              >
                                {busy === 'save' ? '保存中…' : '保存'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  <section className={`assetpanel${openPanel === 'note' ? ' assetpanel--open' : ''}`}>
                    <button type="button" className="assetpanel__head" aria-expanded={openPanel === 'note'} onClick={() => togglePanel('note')}>
                      <span className="assetpanel__title">用户补充设定</span>
                      <span className="assetpanel__meta">{detail.settingNote ? '已填写' : '空'}</span>
                      <span className="assetpanel__chev">{openPanel === 'note' ? '收起' : '展开'}</span>
                    </button>
                    <div className="assetpanel__body">
                      <label className="formrow assetnote">
                        <span>它究竟是什么</span>
                        <textarea
                          rows={3}
                          aria-label="用户补充设定"
                          value={settingNoteDraft}
                          onChange={(event) => setSettingNoteDraft(event.target.value)}
                          onBlur={() => void saveSettingNote()}
                          placeholder="例如「身上缠的是铁链，不是蛇」"
                        />
                      </label>
                    </div>
                  </section>

                  <section className={`assetpanel${openPanel === 'alias' ? ' assetpanel--open' : ''}`}>
                    <button type="button" className="assetpanel__head" aria-expanded={openPanel === 'alias'} onClick={() => togglePanel('alias')}>
                      <span className="assetpanel__title">别名</span>
                      <span className="assetpanel__meta">{detail.aliases.length ? `${detail.aliases.length} 个` : '空'}</span>
                      <span className="assetpanel__chev">{openPanel === 'alias' ? '收起' : '展开'}</span>
                    </button>
                    <div className="assetpanel__body">
                      <div className="aliaslist">
                        {detail.aliases.length === 0 && (
                          <span className="muted">还没有别名。拆镜检查层命中后会按需补充。</span>
                        )}
                        {detail.aliases.map((alias) => (
                          <span className="aliaschip" key={alias}>
                            {alias}
                            <button
                              type="button"
                              aria-label={`删除别名 ${alias}`}
                              title="删除这个别名"
                              disabled={busy !== null}
                              onClick={() => void removeAlias(alias)}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                      <label className="formrow">
                        <span>新增别名</span>
                        <input
                          value={aliasDraft}
                          maxLength={30}
                          aria-label="新增别名"
                          placeholder="同一事物的另一个叫法"
                          onChange={(event) => setAliasDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void addAlias();
                            }
                          }}
                        />
                      </label>
                      <div className="formrow formrow--act assetedit__act">
                        <span className="muted">别名只用于按名字绑定资产，不改造型，也不会让旧视频标黄。</span>
                        <button type="button" className="btn btn--small" disabled={busy !== null || !aliasDraft.trim()} onClick={() => void addAlias()}>
                          添加
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className={`assetpanel${openPanel === 'brief' ? ' assetpanel--open' : ''}`}>
                    <button type="button" className="assetpanel__head" aria-expanded={openPanel === 'brief'} onClick={() => togglePanel('brief')}>
                      <span className="assetpanel__title">参考图形象描述</span>
                      <span className="assetpanel__meta">{briefImage?.brief ? '已生成' : '未生成'}</span>
                      <span className="assetpanel__chev">{openPanel === 'brief' ? '收起' : '展开'}</span>
                    </button>
                    <div className="assetpanel__body">
                      {briefImage ? (
                        <div className="assetbrief">
                          <div className="assetbrief__head">
                            <span>
                              形象描述 · {briefImage.isPrimary ? '主图' : '备选图'}
                            </span>
                            <div className="assetbrief__act">
                              <button
                                type="button"
                                className="btn btn--small"
                                disabled={busy !== null}
                                onClick={() => void generateBrief(briefImage.id)}
                              >
                                {busy === 'brief' ? '看图生成中…' : briefImage.brief ? '✦ 重新看图生成' : '✦ 看图生成'}
                              </button>
                              {briefTarget !== (detail.images.find((image) => image.isPrimary) ?? detail.images[0])?.id && (
                                <button
                                  type="button"
                                  className="btn btn--small btn--ghost"
                                  onClick={() => setBriefTarget((detail.images.find((image) => image.isPrimary) ?? detail.images[0])?.id ?? null)}
                                >
                                  回到主图
                                </button>
                              )}
                            </div>
                          </div>
                          <textarea
                            rows={3}
                            aria-label="形象描述"
                            value={briefDraft}
                            onChange={(event) => setBriefDraft(event.target.value)}
                            onBlur={() => void saveBrief()}
                            placeholder="一句话说清这张图里长什么样；生成视频时随参考图一起交给模型"
                          />
                        </div>
                      ) : (
                        <p className="muted">先在下方候选图里选一张，再让模型看图写描述。</p>
                      )}
                    </div>
                  </section>

                  <section className={`assetpanel${openPanel === 'source' ? ' assetpanel--open' : ''}`}>
                    <button type="button" className="assetpanel__head" aria-expanded={openPanel === 'source'} onClick={() => togglePanel('source')}>
                      <span className="assetpanel__title">来源与状态</span>
                      <span className="assetpanel__meta">{detail.promptVersion ? '剧本抽取' : '手工创建'}</span>
                      <span className="assetpanel__chev">{openPanel === 'source' ? '收起' : '展开'}</span>
                    </button>
                    <div className="assetpanel__body">
                      <div className="provenance">
                        {detail.sourceQuote && <blockquote>“{detail.sourceQuote}”</blockquote>}
                        <div className="muted">
                          {detail.promptVersion ? `抽取自 ${detail.promptVersion}` : '手工创建'} · 更新于{' '}
                          {formatTime(detail.updatedAt)}
                        </div>
                      </div>
                      {version && version.staleImages > 0 && (
                        <p className="warnline">{version.staleImages} 张图的文字或风格需要复核，复用前请查看大图确认。</p>
                      )}
                      <p className="assetpanel__hint">点大图可查看原图；全局风格在页面顶部统一维护。</p>
                    </div>
                  </section>
                </aside>
              </div>
            </>
          )}
        </section>
      </div>

      {extractionPreview && (
        <AssetExtractionDialog
          preview={extractionPreview}
          onClose={() => setExtractionPreview(null)}
          onApply={async (keepAssetIds) => {
            const result = await window.starmix.applyAssetExtraction(extractionPreview.token, keepAssetIds);
            setExtractionPreview(null);
            setToast(summarizeExtraction(result));
            await refresh();
          }}
        />
      )}

      {promptPreparation && <AssetPromptDraftDialog key={promptPreparation.sourceFingerprint} draft={promptPreparation} onClose={() => setPromptPreparation(null)} onApply={(text, fingerprint) => {
        if (promptPreparation.versionId !== versionId) { setPromptPreparation(null); return; }
        setPromptDraft(text);
        setPromptSourceFingerprint(fingerprint);
        setPromptPreparation(null);
        setToast('已应用视觉细节草稿，可继续编辑；保存后才用于生成');
      }} />}

      {imagePreview && <div className="overlay overlay--drawer" role="presentation">
        <section className="dialog dialog--asset-preview dialog--drawer" role="dialog" aria-modal="true" aria-label="资产生成预览">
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

      {confirmAsk && (
        <ConfirmDialog
          title={confirmAsk.title}
          message={confirmAsk.message}
          confirmLabel={confirmAsk.confirmLabel}
          onConfirm={() => {
            const resolve = confirmAsk.resolve;
            setConfirmAsk(null);
            resolve(true);
          }}
          onCancel={() => {
            const resolve = confirmAsk.resolve;
            setConfirmAsk(null);
            resolve(false);
          }}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
