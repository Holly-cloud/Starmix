import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@canvas/index.css';
import Canvas from '@canvas/components/Canvas';
import Toast from '@canvas/components/Toast';
import { useAutoSave } from '@canvas/hooks/useAutoSave';
import { useAppStore } from '@canvas/store/useAppStore';
import { initializeIconCache } from '@canvas/services/iconCacheService';
import { installAbortSignalCompatibility } from '@canvas/utils/abortSignalCompatibility';
import { applyCanvasSeed } from './canvas/seed-canvas';
import { findBindingByTarget, removeBinding, upsertBinding } from './canvas/canvas-bindings';
import { canvasDocumentNameOf, canvasTitleOf, nextCanvasName, type StarmixCanvasEntry } from './canvas/canvas-catalog';
import { prepareCanvasStorage } from './canvas/canvas-storage';
import { GenerationRecovery } from './host/generation-recovery';
import CanvasHome from './ui/canvas-home';
import GenerationLog from './ui/generation-log';
import { starmixCanvasApi } from './host/access';

installAbortSignalCompatibility();
initializeIconCache();

const params = new URLSearchParams(window.location.search);
/** 已有画布文档 id；首页点卡片时带上，直接切到那一份 */
const starmixCanvasId = params.get('canvasId') || '';
/** 有值 = 这份画布属于某一集的某一套分镜 */
const starmixEpisodeId = params.get('episodeId') || '';
const starmixSetId = params.get('setId') || '';
const starmixDurationTarget = Number(params.get('durationTarget')) || 30;
const starmixCanvasName = params.get('name') || '';
const starmixWantsSeed = params.get('seed') === '1' && Boolean(starmixEpisodeId);
/** 首页模式：先列已有画布，挑一份再进去 */
const starmixHome = params.get('home') === '1';
const AINodeDialog = lazy(() => import('@canvas/components/nodes/AINodeDialog'));
const OutputHistoryPanel = lazy(() => import('@canvas/components/OutputHistoryPanel'));

let bootPromise: Promise<SeedPlayback | null> | null = null;

/** 本集分镜按清单补进画布；已经铺过的节点原样保留 */
interface SeedPlayback {
  addedSegments: number;
  addedAssets: number;
  missing: number;
}

/** 一次要打开的画布；首页点卡片时带 canvasId 与集套，直达时只有 URL 上有的那些 */
interface CanvasTarget {
  canvasId: string;
  episodeId: string;
  setId: string;
  durationTarget: number;
  name: string;
  /** 集绑定画布才铺分镜 */
  seed: boolean;
}

const urlTarget: CanvasTarget = {
  canvasId: starmixCanvasId,
  episodeId: starmixEpisodeId,
  setId: starmixSetId,
  durationTarget: starmixDurationTarget,
  name: starmixCanvasName,
  seed: starmixWantsSeed,
};

/** 本集分镜按清单补进画布；已经铺过的节点原样保留 */
async function seedFromShots(target: CanvasTarget): Promise<SeedPlayback | null> {
  if (!target.seed || !target.episodeId) return null;
  const host = starmixCanvasApi();
  if (!host?.getCanvasSeed) return null;
  const seed = await host.getCanvasSeed({
    episodeId: target.episodeId,
    durationTarget: target.durationTarget,
    setId: target.setId || null,
  });
  const stats = applyCanvasSeed(seed);
  if (stats.addedSegments === 0 && stats.addedAssets === 0 && stats.addedEdges === 0) return null;
  return {
    addedSegments: stats.addedSegments,
    addedAssets: stats.addedAssets,
    missing: seed.missingAssetNames.length,
  };
}

function ensureBoot(): Promise<SeedPlayback | null> {
  bootPromise ??= bootstrap(urlTarget);
  return bootPromise;
}

async function bootstrap(target: CanvasTarget, forceNew = false): Promise<SeedPlayback | null> {
  await prepareCanvasStorage();
  // 自检的 fresh=1：跳过复用，每次都从空画布开始。
  const forceFresh = forceNew || (params.get('qa') === '1' && params.get('fresh') === '1');
  const hasDoc = (id: string): boolean => Boolean(id)
    && useAppStore.getState().projects.some((project) => project.id === id);

  let canvasId = !forceFresh && hasDoc(target.canvasId) ? target.canvasId : null;
  if (!canvasId && !forceFresh && target.episodeId) {
    const binding = findBindingByTarget(target.episodeId, target.setId);
    if (binding && hasDoc(binding.canvasId)) canvasId = binding.canvasId;
  }

  if (!canvasId) {
    const isStoryboard = Boolean(target.episodeId);
    const canvasName = target.name || (isStoryboard
      ? '本集分镜'
      : nextCanvasName(useAppStore.getState().projects.map((project) => project.name)));
    const created = await useAppStore.getState().createProject(canvasName);
    if (!created) {
      const current = useAppStore.getState();
      // 自检把状态摊开方便定位；正式界面只说失败，不暴露内部标志。
      throw new Error(params.get('qa') === '1'
        ? `无法创建画布（creating=${current.isCreatingProject} returning=${current.isReturningToStartPage} load=${current.projectLoadStatus} projects=${current.projects.length}）`
        : '无法创建画布');
    }
    canvasId = created;
    if (isStoryboard) {
      upsertBinding({
        canvasId,
        episodeId: target.episodeId,
        setId: target.setId,
        durationTarget: target.durationTarget,
        name: canvasName,
      });
    }
  } else if (useAppStore.getState().currentProjectId !== canvasId) {
    await useAppStore.getState().switchProject(canvasId);
    if (useAppStore.getState().currentProjectId !== canvasId) throw new Error('画布切换失败');
  }

  return seedFromShots(target);
}

/**
 * 等画布挂载、节点被测量完，再适配一次视图。
 *
 * 适配依赖画布组件已挂载（否则没人收事件）与节点测量尺寸已就位（fitView 只认已测量的节点），
 * React Flow 登记节点与 DOM 渲染不是同一拍，所以可能要试几轮。
 *
 * 停止条件按「有没有节点能被看到」判断，而不是要求所有节点都居中：节点铺得比窗口宽时，
 * 全居中永远做不到，会变成每隔一轮把用户刚拖动的视图拉回去。用户自己动了视图后，
 * 只要节点可见就不再自动适配。
 */
async function fitWhenCanvasReady(isCancelled: () => boolean, timeoutMs = 12_000): Promise<void> {
  const started = Date.now();
  let userMoved = false;
  const watched: HTMLElement[] = [];
  const markUserMove = () => {
    userMoved = true;
  };
  const watchUserMove = () => {
    const canvas = document.querySelector<HTMLElement>('.react-flow');
    if (!canvas || watched.includes(canvas)) return;
    canvas.addEventListener('pointerdown', markUserMove, true);
    canvas.addEventListener('wheel', markUserMove, { capture: true, passive: true });
    watched.push(canvas);
  };
  try {
    while (Date.now() - started < timeoutMs && !isCancelled()) {
      watchUserMove();
      const ready = await new Promise<boolean>((resolve) => {
        requestAnimationFrame(() => {
          const nodes = [...document.querySelectorAll('.react-flow__node')];
          // 没有节点时不算就绪：空数组的 every 会返回 true，会把适配提前放出去。
          resolve(nodes.length > 0 && nodes.every((node) => node.getBoundingClientRect().width > 0));
        });
      });
      if (!ready) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }
      if (isCancelled()) return;
      // 用户已经能看见节点还自己动了视图，就以用户为准，不再拉回。
      if (userMoved && nodesVisible()) return;
      window.dispatchEvent(new CustomEvent('canvas-fit-view', { detail: { source: 'user' } }));
      await new Promise((resolve) => setTimeout(resolve, 800));
      // 有节点进了视野就算适配成功；还在外面说明 React Flow 还没登记节点，再来一轮。
      if (isCancelled() || nodesVisible()) return;
    }
  } finally {
    for (const canvas of watched) {
      canvas.removeEventListener('pointerdown', markUserMove, true);
      canvas.removeEventListener('wheel', markUserMove, true);
    }
  }
}

/** 至少有一个节点的中心落在窗口里，用户就算看得见；空画布算完成 */
function nodesVisible(): boolean {
  const nodes = [...document.querySelectorAll('.react-flow__node')];
  if (!nodes.length) return true;
  return nodes.some((node) => {
    const box = node.getBoundingClientRect();
    const middleX = box.left + box.width / 2;
    const middleY = box.top + box.height / 2;
    return middleX > 0 && middleX < window.innerWidth && middleY > 0 && middleY < window.innerHeight;
  });
}

function Host() {
  useAutoSave();
  const [phase, setPhase] = useState<'loading' | 'home' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [canvasTitle, setCanvasTitle] = useState(
    starmixCanvasName || (starmixEpisodeId ? '本集分镜' : '画布'),
  );

  // 宿主不挂上游 Header，Ctrl+S 由这里接管：手动保存成功才能解除自动保存暂停。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      void useAppStore.getState().saveCurrentProject();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [seedPlayback, setSeedPlayback] = useState<SeedPlayback | null>(null);

  const start = (fresh: boolean) => {
    bootPromise = bootstrap(urlTarget, fresh);
    setPhase('loading');
    setMessage('');
    bootPromise.then(
      (playback) => {
        setSeedPlayback(playback ?? null);
        setPhase('ready');
      },
      (error: unknown) => {
        // 失败后清掉缓存，重试时重新走一次创建/切换流程。
        bootPromise = null;
        setMessage(error instanceof Error ? error.message : String(error));
        setPhase('error');
      },
    );
  };

  useEffect(() => {
    // 首页模式不进任何画布，由首页自己挑。
    if (starmixHome) return;
    start(false);
  }, []);

  // 首页模式：确保存储就绪，不进任何画布，等用户挑一份。
  useEffect(() => {
    if (!starmixHome) return;
    void (async () => {
      await prepareCanvasStorage();
      const store = useAppStore.getState();
      // 初始化会顺带打开上次的画布；首页不是画布，先释放掉，删除画布时才有干净的落点状态。
      if (store.currentProjectId) await store.returnToStartPage();
      // 上一次画布加载失败不应污染首页：没有活跃画布时，状态回到可操作。
      const current = useAppStore.getState();
      if (!current.currentProjectId && current.projectLoadStatus === 'error') {
        useAppStore.setState({ projectLoadStatus: 'ready' });
      }
      setPhase('home');
    })().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : String(error));
      setPhase('error');
    });
  }, []);

  /** 返回画布首页：先保存当前画布，保存失败就留在画布。 */
  const backToHome = async () => {
    const released = await useAppStore.getState().returnToStartPage();
    if (!released) return;
    bootPromise = null;
    setSeedPlayback(null);
    setMessage('');
    setPhase('home');
  };

  /** 删除画布文档：只删画布本身，不动 Starmix 的项目、集与分镜套。 */
  const deleteFromHome = async (entry: StarmixCanvasEntry): Promise<void> => {
    const store = useAppStore.getState();
    if (store.currentProjectId === entry.canvasId) {
      const released = await store.returnToStartPage();
      if (!released) throw new Error('当前画布保存失败，暂时不能删除');
    }
    // 首页列表可能来自上一次启动的旧目录；先刷新，避免拿着失效的 native 绑定去删。
    // 目录刷新失败不阻断删除，继续用现有状态尝试。
    await useAppStore.getState().refreshProjectCatalog().catch(() => undefined);
    const stillExists = (): boolean => useAppStore.getState().projects
      .some((project) => project.id === entry.canvasId);
    if (stillExists()) {
      await store.deleteProject(entry.canvasId);
      if (stillExists()) throw new Error('删除未完成，请稍后重试');
    }
    removeBinding(entry.canvasId);
  };

  /** 首页新建普通画布：画布文档不绑定任何 Starmix 项目。 */
  const createCanvasFromHome = async (): Promise<void> => {
    await prepareCanvasStorage();
    const name = nextCanvasName(useAppStore.getState().projects.map((project) => project.name));
    const canvasId = await useAppStore.getState().createProject(name);
    if (!canvasId) throw new Error('无法新建画布');
    bootPromise = Promise.resolve(null);
    setSeedPlayback(null);
    setMessage('');
    setCanvasTitle(name);
    setPhase('ready');
  };

  // 首页点卡片：带 canvasId 直接切到那份文档；分镜画布再按集套补一次清单。
  const openFromHome = (entry: StarmixCanvasEntry) => {
    const { binding, target } = entry;
    const next: CanvasTarget = {
      canvasId: entry.canvasId,
      episodeId: binding?.episodeId ?? '',
      setId: binding?.setId ?? '',
      durationTarget: binding?.durationTarget ?? target?.durationTarget ?? 30,
      name: entry.kind === 'storyboard'
        ? (target ? canvasDocumentNameOf(target) : binding?.name ?? '')
        : entry.summary.name,
      // 原集套已经不在时只打开画布，不再补种。
      seed: entry.kind === 'storyboard' && Boolean(target),
    };
    setCanvasTitle(entry.kind === 'storyboard'
      ? (target ? canvasTitleOf(target) : binding?.name ?? entry.summary.name)
      : entry.summary.name);
    bootPromise = bootstrap(next);
    setPhase('loading');
    setMessage('');
    bootPromise.then(
      (playback) => {
        setSeedPlayback(playback ?? null);
        setPhase('ready');
      },
      (error: unknown) => {
        bootPromise = null;
        setMessage(error instanceof Error ? error.message : String(error));
        setPhase('error');
      },
    );
  };

  // 窗口已经开着同一份画布时，主进程只会发一条刷新消息，不重载窗口。
  useEffect(() => {
    const host = starmixCanvasApi();
    if (!host?.onCanvasSeedRefresh) return;
    return host.onCanvasSeedRefresh(() => {
      const binding = findBindingByTarget(urlTarget.episodeId, urlTarget.setId);
      if (!binding || useAppStore.getState().currentProjectId !== binding.canvasId) return;
      void seedFromShots(urlTarget).then((playback) => {
        if (playback) setSeedPlayback(playback);
      });
    });
  }, []);

  // 当前项目变化后适配一次视图：从首页进来时节点可能铺在视口外，不适配就看不见。
  // 用轮询而不是 effect 里的定时器：画布挂载会引发重渲染并清理 effect，定时器随之被取消。
  // 切换项目时要把上一轮的适配停掉，否则旧轮次会继续往新画布上派 fit。
  const currentProjectId = useAppStore((state) => state.currentProjectId);
  useEffect(() => {
    if (phase !== 'ready' || !currentProjectId) return;
    let cancelled = false;
    void fitWhenCanvasReady(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [phase, currentProjectId]);

  // 画布就绪后提示铺入结果。
  useEffect(() => {
    if (phase !== 'ready') return;
    const store = useAppStore.getState();
    if (seedPlayback) {
      store.showToast(`已铺 ${seedPlayback.addedSegments} 段 · ${seedPlayback.addedAssets} 张资产`, 'success');
      if (seedPlayback.missing > 0) {
        store.showToast(`${seedPlayback.missing} 个资产还没出图，没有导入`, 'info');
      }
    }
  }, [phase, seedPlayback]);

  if (phase === 'home') {
    return <CanvasHome onOpen={openFromHome} onDelete={deleteFromHome} onCreate={createCanvasFromHome} />;
  }

  if (phase === 'ready') {
    return (
      <>
        <div className="pointer-events-none fixed left-1/2 top-2 z-50 -translate-x-1/2">
          <div className="pointer-events-auto flex max-w-[520px] items-center gap-1 rounded-xl border border-canvas-border bg-canvas-surface/85 p-1 pl-1.5 shadow-lg backdrop-blur">
            <button
              type="button"
              onClick={() => void backToHome()}
              className="ui-btn ui-btn--ghost ui-btn--sm shrink-0"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
              返回首页
            </button>
            <span className="truncate pr-2 text-xs text-canvas-text-muted">{canvasTitle}</span>
          </div>
        </div>
        <Canvas />
        <GenerationRecovery />
        {/* 节点生成对话框、输出历史与全局提示由 App 装配；宿主只渲染 Canvas，必须补上。 */}
        <Suspense fallback={null}>
          <AINodeDialog />
        </Suspense>
        <Suspense fallback={null}>
          <OutputHistoryPanel />
        </Suspense>
        <GenerationLog />
        <Toast />
      </>
    );
  }

  if (phase === 'error') {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas-bg text-canvas-text">
        <div className="max-w-md rounded-xl border border-canvas-border bg-canvas-surface p-5 text-center">
          <p className="text-sm">画布启动失败：{message}</p>
          <div className="mt-4 flex justify-center gap-2">
            {starmixHome ? (
              <button type="button" className="ui-btn ui-btn--secondary" onClick={() => setPhase('home')}>
                返回画布首页
              </button>
            ) : (
              <>
                <button type="button" className="ui-btn ui-btn--secondary" onClick={() => start(false)}>
                  重试
                </button>
                <button type="button" className="ui-btn ui-btn--primary" onClick={() => start(true)}>
                  新建空白画布
                </button>
              </>
            )}
          </div>
          {!starmixHome && (
            <p className="mt-3 text-xs text-canvas-text-muted">新建空白画布不会删除已生成的项目，只会重新建立这份画布文档。</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-canvas-bg text-canvas-text">
      <div className="text-sm">正在打开画布…</div>
    </div>
  );
}

if (params.get('qa') === '1') {
  (window as unknown as { __starmixCanvasQa?: unknown }).__starmixCanvasQa = {
    state: () => useAppStore.getState(),
    nodeIds: () => useAppStore.getState().nodes.map((node) => node.id),
    setPrompt: (nodeId: string, prompt: string) => useAppStore.getState().updateNodeData(nodeId, { prompt }),
    mentionImages: async (prompt: string) => {
      const { resolveMentionImageReferences } = await import('./canvas/mention-references');
      return resolveMentionImageReferences(prompt);
    },
    generate: async (nodeId: string) => {
      await ensureBoot();
      const { executeGeneration } = await import('@canvas/services/generationService');
      return executeGeneration(nodeId);
    },
  };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
