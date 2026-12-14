import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { JSX } from 'react';
import { History, PanelRightClose, PenLine, ScanFace, Tags, Trash2, Type } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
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
import { AssetStylePills } from '../generate/renderer/AssetStylePills';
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

const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };
const TYPE_ORDER: AssetType[] = ['character', 'scene', 'prop'];
const ROLE_LABEL: Record<string, string> = {
  sheet: '设定板',
  front: '单人像',
  group: '群像',
  prop: '道具',
  scene: '场景',
};

const VIEW_LABEL: Record<string, string> = {
  front: '平视全景',
  top: '俯视',
  back: '反向平视',
  'back-top': '反向俯视',
  board: '四视图整图',
  grid: '整图未切分',
};

function imageLabel(image: { role: string; viewLabel?: string }): string {
  const role = ROLE_LABEL[image.role] ?? '参考图';
  const view = image.viewLabel ? VIEW_LABEL[image.viewLabel] ?? image.viewLabel : '';
  return view ? `${role} · ${view}` : role;
}
type DetailPanel = 'text' | 'note' | 'alias' | 'brief' | 'source';

const DETAIL_PANELS: { id: DetailPanel; label: string; short: string; icon: LucideIcon }[] = [
  { id: 'text', label: '造型与文字', short: '造型', icon: Type },
  { id: 'note', label: '用户补充设定', short: '补充', icon: PenLine },
  { id: 'alias', label: '别名', short: '别名', icon: Tags },
  { id: 'brief', label: '参考图形象描述', short: '参考图', icon: ScanFace },
  { id: 'source', label: '来源与状态', short: '来源', icon: History },
];

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function shortHash(hash: string): string {
  const bare = hash.replace(/^sha256-/, '');
  return bare.length > 8 ? `sha256-${bare.slice(0, 8)}…` : hash;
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

      <div className={`assets${detailOpen ? ' assets--detail' : ''}`}>
        <aside className="assetlist" aria-label="资产分类">
          {groupTypes.length > 1 && (
            <nav className="assetjump" aria-label="资产分类快速跳转">
              {groupTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  className={`assetjump__btn${activeType === type ? ' assetjump__btn--active' : ''}`}
                  aria-current={activeType === type ? 'true' : undefined}
                  onClick={() => jumpToGroup(type)}
                >
                  {TYPE_LABEL[type]}
                </button>
              ))}
            </nav>
          )}
          <div className="assetlist__scroll" ref={listScrollRef}>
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
                <section
                  className="assetgroup"
                  key={type}
                  ref={(el) => {
                    if (el) groupEls.current.set(type, el);
                    else groupEls.current.delete(type);
                  }}
                >
                  <div className="assetgroup__label">
                    <span>{TYPE_LABEL[type]}</span>
                    <span>{group.length}</span>
                  </div>
                  <div className="assetgroup__grid">
                    {group.map((item) => {
                      // 按地址记住加载失败的封面：重新生成后地址变了，就该再试一次
                      const cover = item.coverUrl && !brokenCovers.includes(item.coverUrl) ? item.coverUrl : null;
                      const itemTask = generation.tasks.find((task) => task.assetId === item.id);
                      const itemActive = itemTask?.status === 'running' || itemTask?.status === 'queued';
                      return (
                      <button
                        key={item.id}
                        type="button"
                        className={`assetitem${item.id === selectedId ? ' assetitem--active' : ''}`}
                        onClick={() => void select(item.id)}
                      >
                        <span className="assetitem__cover">
                          {cover ? (
                            <img
                              src={cover}
                              alt=""
                              loading="lazy"
                              onError={() => setBrokenCovers((prev) => (prev.includes(cover) ? prev : [...prev, cover]))}
                            />
                          ) : (
                            <span className="assetitem__ph">{TYPE_LABEL[type].charAt(0)}</span>
                          )}
                          {itemActive && (
                            <span className="assetbusy" aria-label={itemTask?.status === 'running' ? '正在生成参考图' : '排队等待生成'}>
                              <span className="assetbusy__ring" />
                            </span>
                          )}
                          {item.isGroup && <span className="assetitem__flag">群像</span>}
                          {item.stale && <span className="assetitem__dot" title="剧本已变，资产需要重抽" />}
                        </span>
                        <span className="assetitem__name">{item.name}</span>
                        <span className="assetitem__meta">
                          {itemActive
                            ? itemTask?.status === 'running' ? '生成中…' : '排队中…'
                            : `${item.versionCount} 造型 · ${item.imageCount > 0 ? `${item.imageCount} 张候选图` : '待生图'}`}
                        </span>
                      </button>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
          </div>
          {detail && detailOpen && (
            <div className="assetrail assetrail--inlist">
              <div className="assetrail__title">{showAllCandidates ? '全部造型参考图' : '当前造型参考图'}</div>
              <div className="images assetrail__strip">
                {stripImages.map((image) => (
                  <button
                    key={image.id}
                    type="button"
                    title={`${image.versionLabel} · ${imageLabel(image)}${image.isPrimary ? '' : ' · 右键设为主图'}`}
                    className={`thumb assetrail__thumb${image.id === stageImage?.id ? ' assetrail__thumb--active' : ''}${image.stale ? ' thumb--stale' : ''}${image.isPrimary ? ' thumb--primary' : ''}`}
                    onClick={() => setStageImageId(image.id)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      void promoteImage(image.id);
                    }}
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
                {hiddenImages.length > 0 && (
                  <button
                    ref={moreBtnRef}
                    type="button"
                    className="thumb thumb--add assetmore__thumb"
                    aria-haspopup="dialog"
                    aria-expanded={moreOpen}
                    aria-label={`查看其余 ${hiddenImages.length} 张参考图`}
                    title={`其余 ${hiddenImages.length} 张参考图`}
                    onClick={() => setMoreOpen((value) => !value)}
                  >
                    <span className="assetmore__face">
                      <span>更多</span>
                      <small>+{hiddenImages.length}</small>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className="thumb thumb--add thumb--gen"
                  disabled={assetBusy || dirty || styleDirty || !styleState?.configured}
                  title={
                    dirty || styleDirty
                      ? '请先保存修改'
                      : styleState?.configured
                        ? '按当前造型文字与全局风格生成参考图'
                        : '请先在页面顶部确定项目全局风格'
                  }
                  onClick={() => void generateImage()}
                >
                  <span>
                    {selectedGenerating
                      ? '生成中…'
                      : `✦ 生成${
                          imageMode === 'four-view'
                            ? '四视图'
                            : imageMode === 'sheet'
                              ? detail.type === 'scene' ? '场景图' : detail.type === 'prop' ? '道具图' : '设定板'
                              : imageMode === 'portrait'
                                ? '单人像'
                                : '群像'
                        }`}
                  </span>
                </button>
                <button
                  type="button"
                  className="thumb thumb--add"
                  disabled={assetBusy}
                  onClick={() => void addImage()}
                >
                  <span>+ 上传</span>
                </button>
                {stageImage && (
                  <button
                    type="button"
                    className="thumb assetrail__delete"
                    disabled={assetBusy}
                    title="删除当前参考图"
                    aria-label="删除当前参考图"
                    onClick={() => void removeImage(stageImage.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
              </div>

              {moreOpen && hiddenImages.length > 0 && (
                <div className="assetmorepop" ref={morePopRef} role="dialog" aria-label={`其余 ${hiddenImages.length} 张参考图`}>
                  {hiddenImages.map((image) => (
                    <button
                      key={image.id}
                      type="button"
                      title={`${image.versionLabel} · ${imageLabel(image)}${image.isPrimary ? '' : ' · 右键设为主图'}`}
                      className={`thumb assetmorepop__item${image.id === stageImage?.id ? ' assetmorepop__item--active' : ''}`}
                      onClick={() => setStageImageId(image.id)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        void promoteImage(image.id);
                      }}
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
                </div>
              )}
            </div>
          )}
        </aside>

        <section className={`assetdetail${detailOpen ? '' : ' assetdetail--closed'}`} aria-hidden={!detailOpen}>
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
                <button type="button" className="btn" onClick={() => {
                  setCreating(false);
                  if (!detail) setDetailOpen(false);
                }}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={pageBusy || !newName.trim() || !newDesc.trim()}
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
                <button
                  type="button"
                  className="btn btn--ghost btn--small assethead__collapse"
                  title="收起详情，让资产铺满"
                  onClick={closeDetail}
                >
                  <PanelRightClose aria-hidden="true" />
                  收起详情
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

                  <div className="assetstagewrap">
                  <div className={`assetstage${selectedGenerating ? ' glow' : ''}`}>
                    <div className="glow__halo" aria-hidden="true" />
                    <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                    <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
                    <div className="assetstage__surface">
                    {stageImage ? (
                      broken.includes(stageImage.id) ? (
                        <div className="assetstage__missing">
                          <span>文件缺失</span>
                          <small>{stageImage.filePath}</small>
                        </div>
                      ) : (
                        <img
                          className="assetstage__img thumb__img"
                          src={stageImage.url}
                          alt={detail.name}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            void promoteImage(stageImage.id);
                          }}
                          onClick={() => {
                            const index = images.findIndex((item) => item.id === stageImage.id);
                            if (index >= 0) setLightbox(index);
                          }}
                          onError={() => setBroken((prev) => (prev.includes(stageImage.id) ? prev : [...prev, stageImage.id]))}
                        />
                      )
                    ) : (
                      <div className="assetstage__empty">
                        <strong>{showAllCandidates ? '还没有参考图' : '当前造型还没有参考图'}</strong>
                        <span>确认造型文字与全局风格后，生成第一张定妆图。</span>
                        <button
                          type="button"
                          className="btn btn--primary btn--small"
                          disabled={assetBusy || dirty || styleDirty || !styleState?.configured}
                          onClick={() => void generateImage()}
                        >
                          {selectedGenerating ? '生成中…' : '✦ 生成第一张'}
                        </button>
                      </div>
                    )}
                    {selectedGenerating && stageImage && (
                      <span className="assetbusy assetbusy--stage" aria-label="正在生成参考图">
                        <span className="assetbusy__ring" />
                      </span>
                    )}
                    </div>
                  </div>
                  </div>

                  <div className="assetrailbar">
                    <span className="muted">
                      {images.length} 张 · {showAllCandidates ? '全部造型' : `当前造型 ${version?.label ?? ''}`}
                    </span>
                    <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowAllCandidates((value) => !value)}>
                      {showAllCandidates ? '只看当前造型' : '查看全部候选图'}
                    </button>
                    {detail.type === 'scene' && (
                      <div className="assetimage__mode" role="group" aria-label="场景生图模式">
                        <button type="button" className={sceneImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={sceneImageMode === 'sheet'} onClick={() => setSceneImageMode('sheet')}>单图 16:9</button>
                        <button type="button" className={sceneImageMode === 'four-view' ? 'assetimage__mode-active' : ''} aria-pressed={sceneImageMode === 'four-view'} onClick={() => setSceneImageMode('four-view')}>四视图 16:9</button>
                      </div>
                    )}
                    {detail.type === 'character' && (
                      <div className="assetimage__mode" role="group" aria-label="角色生图模式">
                        <button type="button" className={characterImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'sheet'} onClick={() => setCharacterImageMode('sheet')}>设定板 16:9</button>
                        <button type="button" className={characterImageMode === 'portrait' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'portrait'} onClick={() => setCharacterImageMode('portrait')}>单人像 3:4</button>
                        <button type="button" className={characterImageMode === 'group' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'group'} onClick={() => setCharacterImageMode('group')}>群像 16:9</button>
                      </div>
                    )}
                  </div>
                </div>

                <aside className={`detail__side${openPanel ? '' : ' detail__side--rail'}`}>
                  {openPanel === null ? (
                    <nav className="detailrail" aria-label="资产详情">
                      {DETAIL_PANELS.map(({ id, label, icon: Icon }) => (
                        <button
                          key={id}
                          type="button"
                          className="detailrail__btn"
                          aria-label={label}
                          title={label}
                          aria-expanded={false}
                          onClick={() => setOpenPanel(id)}
                        >
                          <Icon aria-hidden="true" />
                          {id === 'text' && dirty && <span className="detailrail__dot" />}
                        </button>
                      ))}
                    </nav>
                  ) : (
                    <div className="detailpanel">
                      <div className="detailtabs" role="tablist" aria-label="资产详情">
                        {DETAIL_PANELS.map(({ id, label, short, icon: Icon }) => (
                          <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={openPanel === id}
                            className={`detailtab${openPanel === id ? ' detailtab--active' : ''}`}
                            title={label}
                            onClick={() => togglePanel(id)}
                          >
                            <Icon aria-hidden="true" />
                            <span>{short}</span>
                            {id === 'text' && dirty && <span className="detailtab__dot" />}
                          </button>
                        ))}
                      </div>
                      <div className="detailpanel__body">
                  <section className={`assetpanel${openPanel === 'text' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                    <div className="assetpanel__head">
                      <span className="assetpanel__title">造型与文字</span>
                      <span className="assetpanel__meta">
                        {version?.label ?? '—'}
                        {dirty && <em className="assetpanel__dirty">有未保存的改动</em>}
                      </span>
                    </div>
                    <div className="assetpanel__body">
                      {version && (
                        <div className="assetedit">
                          <div className="formrow assetedit__name">
                            <div className="formrow__lab">
                              <span>造型名</span>
                              <span className="assetedit__nameacts">
                                <label className="checkline" title="改描述不重画图">
                                  <input type="checkbox" checked={version.isLocked} onChange={() => void toggleLock()} />
                                  锁定
                                </label>
                                <button type="button" className="btn btn--ghost btn--small" title="删除此造型" onClick={() => void removeVersion()}>
                                  删
                                </button>
                              </span>
                            </div>
                            <input value={labelDraft} onChange={(event) => setLabelDraft(event.target.value)} />
                          </div>

                          <label className="formrow">
                            <span className="formrow__lab"><span>描述</span><span className="formrow__count">{descDraft.length} 字</span></span>
                            <textarea ref={descRef} className="assetedit__desc" aria-label="资产描述" value={descDraft} onChange={(event) => setDescDraft(event.target.value)} />
                          </label>

                          <label className="formrow">
                            <span className="formrow__lab"><span>生图提示词</span><span className="formrow__count">{promptDraft.length} 字</span></span>
                            <textarea
                              ref={promptRef}
                              className="assetedit__prompt"
                              aria-label="生图提示词"
                              value={promptDraft}
                              onChange={(event) => setPromptDraft(event.target.value)}
                              placeholder="写清轮廓、结构、材质与辨识点，可按视觉维度分段描述"
                            />
                          </label>

                          <div className="formrow formrow--act assetedit__act">
                            <label className="checkline" title="模型可提出美术补全建议，逐项确认后采用">
                              <input type="checkbox" aria-label="允许提出美术补全建议" disabled={assetBusy} checked={allowDesignDetails} onChange={e => setAllowDesignDetails(e.target.checked)} />
                              允许美术补全
                            </label>
                            <button
                              type="button"
                              className="btn btn--small"
                              disabled={assetBusy || !version || dirty || styleDirty}
                              title={dirty || styleDirty ? '请先保存修改' : '结合原文依据与同类资产展开专属视觉细节'}
                              onClick={() => void regeneratePrompt()}
                            >
                              {busy === 'prompt' ? '展开中…' : '✦ 展开视觉细节'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    {version && (
                      <div className="assetpanel__foot">
                        <span className={dirty ? 'warnline' : 'muted'} title={version.contentHash}>
                          {dirty ? '有未保存的改动' : shortHash(version.contentHash)}
                        </span>
                        <div className="assetedit__footact">
                          <button type="button" className="btn btn--ghost btn--small" disabled={assetBusy || promptDraft === (version.genPrompt ?? '')} onClick={() => { setPromptDraft(version.genPrompt ?? ''); setPromptSourceFingerprint(null); setError(null); }}>撤销提示词修改</button>
                          <button
                            type="button"
                            className="btn btn--primary btn--small"
                            disabled={!dirty || assetBusy}
                            onClick={() => void saveVersion()}
                          >
                            {busy === 'save' ? '保存中…' : '保存'}
                          </button>
                        </div>
                      </div>
                    )}
                  </section>

                  <section className={`assetpanel${openPanel === 'note' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                    <div className="assetpanel__head">
                      <span className="assetpanel__title">用户补充设定</span>
                      <span className="assetpanel__meta">{detail.settingNote ? '已填写' : '空'}</span>
                    </div>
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

                  <section className={`assetpanel${openPanel === 'alias' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                    <div className="assetpanel__head">
                      <span className="assetpanel__title">别名</span>
                      <span className="assetpanel__meta">{detail.aliases.length ? `${detail.aliases.length} 个` : '空'}</span>
                    </div>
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
                              disabled={assetBusy}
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
                        <button type="button" className="btn btn--small" disabled={assetBusy || !aliasDraft.trim()} onClick={() => void addAlias()}>
                          添加
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className={`assetpanel${openPanel === 'brief' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                    <div className="assetpanel__head">
                      <span className="assetpanel__title">参考图形象描述</span>
                      <span className="assetpanel__meta">{briefImage?.brief ? '已生成' : '未生成'}</span>
                    </div>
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
                                disabled={assetBusy}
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

                  <section className={`assetpanel${openPanel === 'source' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                    <div className="assetpanel__head">
                      <span className="assetpanel__title">来源与状态</span>
                      <span className="assetpanel__meta">{detail.promptVersion ? '剧本抽取' : '手工创建'}</span>
                    </div>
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
                      </div>
                    </div>
                  )}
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
