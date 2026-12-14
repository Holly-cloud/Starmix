import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { JSX } from 'react';
import type {
  AssetDetail,
  AssetExtractionApplyResult,
  AssetExtractionPreview,
  AssetListItem,
  AssetType,
  AssetSourceState,
  ProjectAssetStyle,
  AssetPromptDraft,
  SplitEngineId,
} from '../../../platform/contract';
import { normalizeAssetStyle } from '../generate/main/style-core.mjs';
import type { AssetImageMode } from '../contract';
import { AssetExtractionDialog } from '../extract/renderer/AssetExtractionDialog';
import { AssetPromptDraftDialog } from '../generate/renderer/AssetPromptDraftDialog';
import type { AssetStyleField } from '../generate/renderer/AssetStylePills';
import { Lightbox } from './Lightbox';
import {
  clearBatch,
  clearGenerationTask,
  getGeneration,
  startBatch,
  startGeneration,
  subscribeGeneration,
  type GenerationInput,
} from './generation-state';
import { ConfirmDialog } from '../../../renderer/src/components/ui/confirm-dialog';
import { messageOf } from '../../../renderer/src/lib/errors';
import type { DetailPanel } from './AssetDetailPanel';
import { AssetDetailPanel } from './AssetDetailPanel';
import { AssetImageGrid } from './AssetImageGrid';
import { AssetList, TYPE_ORDER } from './AssetList';
import { AssetBriefPanel, AssetTextPanel } from './AssetPromptPanel';
import { AssetToolBars } from './AssetToolBars';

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
  /** 右侧详情默认收起，点资产后推出；保留已加载的详情，收起时不再闪回占位 */
  const [detailOpen, setDetailOpen] = useState(false);
  const [versionId, setVersionId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<null | 'extract' | 'extract-missing' | 'save' | 'image' | 'prompt' | 'style' | 'brief'>(null);
  const generation = useSyncExternalStore(subscribeGeneration, getGeneration);
  const batch = generation.batch?.projectId === projectId ? generation.batch : null;
  /** 当前打开资产的出图任务；生成跑在主进程，切页回来仍然有效 */
  const selectedTask = generation.tasks.find((task) => task.assetId === selectedId);
  const selectedGenerating = selectedTask?.status === 'running' || selectedTask?.status === 'queued';
  const anyGenerating = generation.tasks.some((task) => task.status === 'running' || task.status === 'queued');
  /** 只挡当前资产的编辑与出图，切到别的资产仍可继续操作 */
  const assetBusy = busy !== null || selectedGenerating;
  /** 提取、删除、改全局风格会动整个资产库或全部指纹，任一出图在跑都先挡住 */
  const pageBusy = busy !== null || anyGenerating;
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
  const [characterImageMode, setCharacterImageMode] = useState<AssetImageMode>('sheet');
  const [sceneImageMode, setSceneImageMode] = useState<'sheet' | 'four-view'>('four-view');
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
  const [styleField, setStyleField] = useState<AssetStyleField | null>(null);
  const [styleError, setStyleError] = useState<string | null>(null);
  const [promptPreparation, setPromptPreparation] = useState<AssetPromptDraft | null>(null);
  const [allowDesignDetails, setAllowDesignDetails] = useState(false);
  const [promptSourceFingerprint, setPromptSourceFingerprint] = useState<string | null>(null);
  const [showAllCandidates, setShowAllCandidates] = useState(true);
  /** 中间大图当前展示的候选图 */
  const [stageImageId, setStageImageId] = useState('');
  /** 缩略图超过四张时，第五格改为「更多」 */
  const [moreOpen, setMoreOpen] = useState(false);
  /** 右侧折叠面板：同时只展开一个，避免详情页出现上下滚动 */
  const [openPanel, setOpenPanel] = useState<DetailPanel | null>(null);
  const [missingOpen, setMissingOpen] = useState(false);
  const [activeType, setActiveType] = useState<AssetType>('character');
  const listScrollRef = useRef<HTMLDivElement>(null);
  const groupEls = useRef(new Map<AssetType, HTMLElement>());
  const jumpLock = useRef<{ type: AssetType; until: number } | null>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const editorState = useRef({ projectId, versionId, labelDraft, descDraft, promptDraft });
  editorState.current = { projectId, versionId, labelDraft, descDraft, promptDraft };

  useEffect(() => {
    for (const el of [descRef.current, promptRef.current]) {
      if (!el) continue;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [descDraft, promptDraft, versionId, openPanel]);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const morePopRef = useRef<HTMLDivElement>(null);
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
      const nextId = list.some((item) => item.id === target) ? target : '';
      setSelectedId(nextId);
      if (nextId) await loadDetail(nextId);
      else {
        setDetail(null);
        setDetailOpen(false);
      }
    },
    [loadDetail, loadMissing, projectId, selectedId],
  );

  // 出图跑在主进程：并发任务可能同时结束，逐条消费结果；只有当前资产需要重载详情
  useEffect(() => {
    const finished = generation.tasks.filter(
      (task) => task.projectId === projectId && (task.status === 'done' || task.status === 'error'),
    );
    if (finished.length === 0) return;
    const doneSelected = finished.find((task) => task.assetId === selectedId && task.outcome?.ok);
    const firstFailure = finished.find((task) => task.outcome && !task.outcome.ok);
    const doneBatch = generation.batch && generation.batch.projectId === projectId && !generation.batch.running
      ? generation.batch
      : null;
    // 先消费再刷新：并发完成时，下一轮 effect 不会重复处理同一批任务
    for (const task of finished) clearGenerationTask(task.assetId);
    if (doneSelected?.outcome) {
      // 新图就是主图，主图台要切到它，不能停在上一张候选
      setStageImageId('');
      setBroken([]);
    }
    if (firstFailure?.outcome) setError(firstFailure.outcome.message);
    void (async () => {
      try {
        setAssets(await window.starmix.listAssets(projectId));
        if (doneSelected?.outcome) {
          if (!doneBatch) setToast(doneSelected.outcome.message);
          await loadDetail(selectedId);
        }
      } catch (cause) {
        fail(cause);
      }
      if (doneBatch) {
        const ok = doneBatch.finished - doneBatch.failed;
        setToast(`批量出图完成：成功 ${ok} 个${doneBatch.failed ? `，失败 ${doneBatch.failed} 个` : ''}`);
        clearBatch();
      }
    })();
  }, [generation, projectId, selectedId, loadDetail]);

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
        setStyleField(null);
        setStyleError(null);
        setSelectedId('');
        setDetail(null);
        setDetailOpen(false);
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
    setSceneImageMode('four-view');
  }, [detail?.id, detail?.type, detail?.isGroup]);

  const imageMode: AssetImageMode =
    detail?.type === 'character' ? characterImageMode : detail?.type === 'scene' ? sceneImageMode : 'sheet';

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

  useEffect(() => {
    setMoreOpen(false);
  }, [detail?.id, showAllCandidates]);

  useEffect(() => {
    if (!moreOpen) return undefined;

    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (morePopRef.current?.contains(target) || moreBtnRef.current?.contains(target)) return;
      setMoreOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setMoreOpen(false);
      moreBtnRef.current?.focus();
    };

    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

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
  const hiddenImages = images.length >= 5 ? images.slice(4) : [];
  const stripImages = hiddenImages.length > 0 ? images.slice(0, 4) : images;
  // 主图优先：当前选中的候选图 → 主图 → 第一张
  // 四视图模式默认看 2×2 整图；点候选图仍能切到单个机位。
  const boardImage = useMemo(
    () => images.find((image) => image.viewLabel === 'board' && image.versionId === version?.id) ?? null,
    [images, version?.id],
  );
  const stageImage = useMemo(
    () =>
      images.find((image) => image.id === stageImageId) ??
      (sceneImageMode === 'four-view' ? boardImage : null) ??
      images.find((image) => image.isPrimary) ??
      images[0] ??
      null,
    [images, stageImageId, sceneImageMode, boardImage],
  );
  const pendingImageCount = useMemo(() => assets.filter((item) => item.imageCount === 0).length, [assets]);
  const groupTypes = useMemo(
    () => TYPE_ORDER.filter((type) => assets.some((item) => item.type === type)),
    [assets],
  );

  // 竖栏高亮跟随列表滚动；点击后的平滑滚动期间先锁住目标分类，避免中途闪到别的分组
  useEffect(() => {
    const container = listScrollRef.current;
    if (!container || groupTypes.length < 2) return undefined;
    const sync = (): void => {
      const lock = jumpLock.current;
      if (lock) {
        if (Date.now() < lock.until) return;
        jumpLock.current = null;
      }
      const containerTop = container.getBoundingClientRect().top;
      let current = groupTypes[0];
      for (const type of groupTypes) {
        const el = groupEls.current.get(type);
        if (el && el.getBoundingClientRect().top - containerTop <= 8) current = type;
      }
      // 滚到底时最后一组到不了顶部，直接算作当前分组
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
        current = groupTypes[groupTypes.length - 1];
      }
      setActiveType(current);
    };
    sync();
    container.addEventListener('scroll', sync, { passive: true });
    // 开关详情会改变列表宽度与分组位置，重排后重新判断当前分组
    const observer = new ResizeObserver(sync);
    observer.observe(container);
    return () => {
      container.removeEventListener('scroll', sync);
      observer.disconnect();
    };
  }, [groupTypes]);

  const select = async (assetId: string): Promise<void> => {
    setSelectedId(assetId);
    setCreating(false);
    setOpenPanel(null);
    setDetailOpen(true);
    try {
      await loadDetail(assetId);
      setError(null);
    } catch (cause) {
      fail(cause);
    }
  };

  const closeDetail = (): void => {
    setDetailOpen(false);
    setCreating(false);
    setOpenPanel(null);
  };

  const jumpToGroup = (type: AssetType): void => {
    const container = listScrollRef.current;
    const target = groupEls.current.get(type);
    if (!container || !target) return;
    const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top - 4;
    jumpLock.current = { type, until: Date.now() + 600 };
    setActiveType(type);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    container.scrollTo({ top: Math.max(0, container.scrollTop + offset), behavior: reduced ? 'auto' : 'smooth' });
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
    if (!detail || !alias || assetBusy) return;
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
    if (!detail || assetBusy) return;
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
    if (assetBusy) return;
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
    if (!version || assetBusy) return;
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

  const saveStyleDraft = async (): Promise<void> => {
    if (!styleState || pageBusy) return;
    setBusy('style');
    setStyleError(null);
    try {
      const next = await window.starmix.updateProjectAssetStyle(projectId, styleDraft, styleState.hash);
      setStyleState(next);
      setStyleDraft(next.profile);
      setStyleField(null);
      await refresh(detail?.id);
      setToast('已保存项目全局风格，现有图片的风格状态已更新');
    } catch (cause) {
      setStyleError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  /** 关闭胶囊 = 提交；保存失败时面板留在原地显示错误 */
  const closeStyleField = (): void => {
    setStyleError(null);
    if (!styleState || !styleDirty) {
      setStyleField(null);
      return;
    }
    void saveStyleDraft();
  };

  const reloadStyle = (): void => {
    void window.starmix.getProjectAssetStyle(projectId).then(async (next) => {
      setStyleState(next);
      setStyleDraft(next.profile);
      setStyleError(null);
      await refresh(detail?.id);
    }).catch((cause) => setStyleError(messageOf(cause)));
  };

  /** 一键出图：交给模块级状态跑，界面切走再回来也不会丢进度 */
  const generateImage = (): void => {
    if (!version || !detail || assetBusy) return;
    if (dirty || styleDirty) { setError('请先保存造型文字与全局风格，再生成'); return; }
    setError(null);
    startGeneration({ projectId, assetId: detail.id, versionId: version.id, mode: imageMode });
  };

  /** 批量出图：只处理还没有参考图的资产，按类型选默认模式，并发由队列统一限制 */
  const generatePendingImages = async (): Promise<void> => {
    if (busy !== null || generation.batch?.running) return;
    if (!styleState?.configured) { setError('请先在页面顶部确定项目全局风格，再批量出图'); return; }
    if (styleDirty) { setError('请先保存全局风格，再批量出图'); return; }
    const pending = assets.filter((item) => item.imageCount === 0);
    if (pending.length === 0) return;
    setError(null);
    let details: Array<Awaited<ReturnType<typeof window.starmix.getAssetDetail>>>;
    try {
      details = await Promise.all(pending.map((item) => window.starmix.getAssetDetail(item.id)));
    } catch (cause) {
      fail(cause);
      return;
    }
    const inputs: GenerationInput[] = [];
    pending.forEach((item, index) => {
      const versionId = details[index]?.activeVersionId ?? details[index]?.versions[0]?.id ?? '';
      if (!versionId) return;
      const mode: AssetImageMode =
        item.type === 'character'
          ? item.isGroup ? 'group' : 'sheet'
          : item.type === 'scene' ? 'four-view' : 'sheet';
      inputs.push({ projectId, assetId: item.id, versionId, mode });
    });
    if (inputs.length === 0) { setError('待生图资产还没有可用造型，请先补资产描述'); return; }
    startBatch(inputs);
  };

  /** 右键候选图 = 设为主图：列表封面、主图台与图片顺序都跟着换 */
  const promoteImage = async (imageId: string): Promise<void> => {
    if (!detail || assetBusy) return;
    const image = detail.images.find((item) => item.id === imageId);
    if (!image || image.isPrimary) return;
    setBusy('image');
    setError(null);
    try {
      await window.starmix.setPrimaryAssetImage(imageId);
      // 封面取的是「当前造型」的主图：主图在别的造型里时，造型也要跟过去
      if (detail.activeVersionId !== image.versionId) {
        await window.starmix.setActiveAssetVersion(detail.id, image.versionId);
      }
      setStageImageId(imageId);
      await refresh(detail.id);
      setToast('已设为主图');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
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
      setDetailOpen(true);
      await refresh(id);
      setError(null);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(null);
    }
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
            {batch ? (
              <span className="assetstats__running">
                批量出图 {batch.finished}/{batch.total}
                {batch.failed > 0 ? ` · 失败 ${batch.failed}` : ''}
              </span>
            ) : pendingImageCount > 0 ? (
              <button
                type="button"
                className="assetstats__action"
                disabled={pageBusy || !styleState?.configured || styleDirty}
                title={
                  !styleState?.configured
                    ? '请先在页面顶部确定项目全局风格'
                    : styleDirty
                      ? '请先保存全局风格'
                      : `按项目全局风格为 ${pendingImageCount} 个待生图资产各生成一张参考图`
                }
                onClick={() => void generatePendingImages()}
              >
                批量出图
              </button>
            ) : null}
            {sourceState && <span>依据 {sourceLabel}</span>}
          </div>
        </div>
        <div className="view__actions">
          <button type="button" className="btn btn--ghost" onClick={onOpenSettings}>
            配置中心
          </button>
          <button type="button" className="btn" onClick={() => {
            setCreating(true);
            setDetailOpen(true);
          }}>
            新增资产
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={pageBusy || styleDirty || !sourceReady}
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

      <AssetToolBars
        styleDraft={styleDraft}
        styleField={styleField}
        styleDirty={styleDirty}
        styleError={styleError}
        busy={busy}
        pageBusy={pageBusy}
        sourceLabel={sourceLabel}
        sourceReady={sourceReady}
        sourceState={sourceState}
        missingAssets={missingAssets}
        missingSelected={missingSelected}
        missingOpen={missingOpen}
        setStyleDraft={setStyleDraft}
        setStyleField={setStyleField}
        setMissingOpen={setMissingOpen}
        closeStyleField={closeStyleField}
        reloadStyle={reloadStyle}
        toggleAllMissing={toggleAllMissing}
        toggleMissing={toggleMissing}
        extractMissing={extractMissing}
      />

      <div className={`assets${detailOpen ? ' assets--detail' : ''}`}>
        <AssetList
          loading={loading}
          assets={assets}
          groupTypes={groupTypes}
          activeType={activeType}
          selectedId={selectedId}
          brokenCovers={brokenCovers}
          generation={generation}
          listScrollRef={listScrollRef}
          groupEls={groupEls}
          jumpToGroup={jumpToGroup}
          select={select}
          setBrokenCovers={setBrokenCovers}
        >
          {detail && detailOpen && (
            <AssetImageGrid
              detail={detail}
              showAllCandidates={showAllCandidates}
              stripImages={stripImages}
              hiddenImages={hiddenImages}
              stageImage={stageImage}
              broken={broken}
              moreOpen={moreOpen}
              assetBusy={assetBusy}
              dirty={dirty}
              styleDirty={styleDirty}
              styleState={styleState}
              selectedGenerating={selectedGenerating}
              imageMode={imageMode}
              moreBtnRef={moreBtnRef}
              morePopRef={morePopRef}
              setStageImageId={setStageImageId}
              setMoreOpen={setMoreOpen}
              setBroken={setBroken}
              promoteImage={promoteImage}
              generateImage={generateImage}
              addImage={addImage}
              removeImage={removeImage}
            />
          )}
        </AssetList>

        <AssetDetailPanel
          textPanel={
            <AssetTextPanel
              openPanel={openPanel}
              version={version}
              dirty={dirty}
              toggleLock={toggleLock}
              removeVersion={removeVersion}
              labelDraft={labelDraft}
              setLabelDraft={setLabelDraft}
              descDraft={descDraft}
              setDescDraft={setDescDraft}
              descRef={descRef}
              promptDraft={promptDraft}
              setPromptDraft={setPromptDraft}
              promptRef={promptRef}
              allowDesignDetails={allowDesignDetails}
              setAllowDesignDetails={setAllowDesignDetails}
              assetBusy={assetBusy}
              styleDirty={styleDirty}
              regeneratePrompt={regeneratePrompt}
              busy={busy}
              saveVersion={saveVersion}
              setPromptSourceFingerprint={setPromptSourceFingerprint}
              setError={setError}
            />
          }
          briefPanel={
            detail ? (
            <AssetBriefPanel
              openPanel={openPanel}
              detail={detail}
              briefImage={briefImage}
              briefTarget={briefTarget}
              briefDraft={briefDraft}
              assetBusy={assetBusy}
              busy={busy}
              setBriefTarget={setBriefTarget}
              setBriefDraft={setBriefDraft}
              generateBrief={generateBrief}
              saveBrief={saveBrief}
            />
            ) : null
          }
          detailOpen={detailOpen}
          creating={creating}
          newType={newType}
          newIsGroup={newIsGroup}
          newName={newName}
          newDesc={newDesc}
          detail={detail}
          nameDraft={nameDraft}
          version={version}
          versionId={versionId}
          stageImage={stageImage}
          images={images}
          broken={broken}
          showAllCandidates={showAllCandidates}
          sceneImageMode={sceneImageMode}
          characterImageMode={characterImageMode}
          openPanel={openPanel}
          dirty={dirty}
          styleDirty={styleDirty}
          styleState={styleState}
          assetBusy={assetBusy}
          pageBusy={pageBusy}
          selectedGenerating={selectedGenerating}
          settingNoteDraft={settingNoteDraft}
          aliasDraft={aliasDraft}
          setCreating={setCreating}
          setDetailOpen={setDetailOpen}
          setNewType={setNewType}
          setNewIsGroup={setNewIsGroup}
          setNewName={setNewName}
          setNewDesc={setNewDesc}
          setNameDraft={setNameDraft}
          setVersionId={setVersionId}
          setLightbox={setLightbox}
          setBroken={setBroken}
          setShowAllCandidates={setShowAllCandidates}
          setSceneImageMode={setSceneImageMode}
          setCharacterImageMode={setCharacterImageMode}
          setOpenPanel={setOpenPanel}
          setSettingNoteDraft={setSettingNoteDraft}
          setAliasDraft={setAliasDraft}
          createAsset={createAsset}
          rename={rename}
          removeAsset={removeAsset}
          closeDetail={closeDetail}
          addVersion={addVersion}
          promoteImage={promoteImage}
          generateImage={generateImage}
          togglePanel={togglePanel}
          saveSettingNote={saveSettingNote}
          removeAlias={removeAlias}
          addAlias={addAlias}
        />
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
