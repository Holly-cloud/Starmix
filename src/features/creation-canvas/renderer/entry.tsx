import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@canvas/index.css';
import Canvas from '@canvas/components/Canvas';
import Toast from '@canvas/components/Toast';
import { useAutoSave } from '@canvas/hooks/useAutoSave';
import { useAppStore } from '@canvas/store/useAppStore';
import { initializeIconCache } from '@canvas/services/iconCacheService';
import { applyAppearanceTheme } from '@canvas/services/appearance/appearanceRuntime';
import { getAppearanceForConfig } from '@canvas/services/appearance/appearanceMigration';
import { installAbortSignalCompatibility } from '@canvas/utils/abortSignalCompatibility';
import { seedLegacyCanvas, type LegacyCanvasDocument } from './canvas/legacy-migration';
import { applyCanvasSeed } from './canvas/seed-canvas';
import CanvasHome from './ui/canvas-home';
import { canvasMappingKey, type StarmixCanvasEntry } from './canvas/canvas-catalog';
import { starmixCanvasApi } from './host/access';

installAbortSignalCompatibility();
initializeIconCache();

const params = new URLSearchParams(window.location.search);
const starmixProjectId = params.get('projectId') || 'default';
const starmixProjectName = params.get('projectName') || '未命名项目';
/** 有值 = 这份画布属于某一集的某一套分镜，不按项目复用 */
const starmixEpisodeId = params.get('episodeId') || '';
const starmixSetId = params.get('setId') || '';
const starmixDurationTarget = Number(params.get('durationTarget')) || 30;
const starmixCanvasName = params.get('name') || '';
const starmixWantsSeed = params.get('seed') === '1' && Boolean(starmixEpisodeId);
/** 首页模式：先列全部落点，挑一份再进去 */
const starmixHome = params.get('home') === '1';
const mappingKey = starmixEpisodeId
  ? `starmix.canvasEpisode.${starmixEpisodeId}.${starmixSetId || 'default'}`
  : `starmix.canvasProject.${starmixProjectId}`;
const AINodeDialog = lazy(() => import('@canvas/components/nodes/AINodeDialog'));
const OutputHistoryPanel = lazy(() => import('@canvas/components/OutputHistoryPanel'));

let bootPromise: Promise<SeedPlayback | null> | null = null;

/** 本集分镜按清单补进画布；已经铺过的节点原样保留 */
interface SeedPlayback {
  addedSegments: number;
  addedAssets: number;
  missing: number;
}

/** 一次要打开的画布落点；首页点卡片时带全套参数，直达时只有 URL 上有的那些 */
interface CanvasTarget {
  projectId: string;
  episodeId: string;
  setId: string;
  durationTarget: number;
  name: string;
  /** 集绑定画布才铺分镜 */
  seed: boolean;
}

const urlTarget: CanvasTarget = {
  projectId: starmixProjectId,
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

/** 初始化存储与主题；首页模式只需要这一步，不进任何画布。 */
async function initStore(): Promise<void> {
  const store = useAppStore.getState();
  await store.initFromDb();
  applyAppearanceTheme(getAppearanceForConfig(useAppStore.getState().config));
}

async function bootstrap(target: CanvasTarget): Promise<SeedPlayback | null> {
  await initStore();

  const state = useAppStore.getState();
  // 迁移自检用 fresh=1 跳过已有映射，每次都从空画布验证一遍迁移。
  const forceFresh = params.get('qa') === '1' && params.get('fresh') === '1';
  const key = canvasMappingKey({
    projectId: target.projectId,
    episodeId: target.episodeId || null,
    setId: target.setId || null,
  });
  const mapped = forceFresh ? null : window.localStorage.getItem(key);
  if (mapped && state.projects.some((project) => project.id === mapped)) {
    if (state.currentProjectId !== mapped) await state.switchProject(mapped);
    if (useAppStore.getState().currentProjectId !== mapped) throw new Error('画布项目切换失败');
    // 重复点「送入画布」：只补新段与新资产，已有节点不动
    return seedFromShots(target);
  }

  const canvasName = target.name || (target.episodeId ? '本集分镜' : `Starmix · ${starmixProjectName}`);
  const canvasId = await state.createProject(canvasName);
  if (!canvasId) {
    const current = useAppStore.getState();
    // 自检把状态摊开方便定位；正式界面只说失败，不暴露内部标志。
    throw new Error(params.get('qa') === '1'
      ? `无法创建画布项目（creating=${current.isCreatingProject} returning=${current.isReturningToStartPage} load=${current.projectLoadStatus} projects=${current.projects.length}）`
      : '无法创建画布项目');
  }
  window.localStorage.setItem(key, canvasId);

  // 旧画布是项目级文档，集画布从空开始，不吃这份迁移
  if (!target.episodeId) {
    const host = starmixCanvasApi();
    if (host?.getLegacyCanvas && useAppStore.getState().nodes.length === 0) {
      const legacy = await host.getLegacyCanvas(target.projectId).catch(() => null);
      if (legacy?.nodes?.length) {
        const count = seedLegacyCanvas(legacy as LegacyCanvasDocument);
        console.log('[starmix] 已迁移旧画布节点', count);
      }
    }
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
    if (fresh) {
      window.localStorage.removeItem(mappingKey);
      bootPromise = null;
    }
    setPhase('loading');
    setMessage('');
    ensureBoot().then(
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

  // 首页模式：只初始化存储，不进任何画布，等用户挑一份。
  useEffect(() => {
    if (!starmixHome) return;
    void initStore().then(
      () => setPhase('home'),
      (error: unknown) => {
        setMessage(error instanceof Error ? error.message : String(error));
        setPhase('error');
      },
    );
  }, []);

  // 首页点卡片：按落点打开对应画布。没建过的落点会在这里新建。
  const openFromHome = (entry: StarmixCanvasEntry) => {
    const { target } = entry;
    const next: CanvasTarget = {
      projectId: target.projectId,
      episodeId: target.episodeId ?? '',
      setId: target.setId ?? '',
      durationTarget: target.durationTarget ?? 30,
      name: target.kind === 'episode'
        ? `第 ${target.episodeSeq ?? ''} 集 · ${target.durationTarget ?? ''} 秒版 · ${target.setLabel ?? '分镜'}`
        : `Starmix · ${target.projectName}`,
      seed: target.kind === 'episode',
    };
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
    return <CanvasHome onOpen={openFromHome} />;
  }

  if (phase === 'ready') {
    return (
      <>
        <Canvas />
        {/* 节点生成对话框、输出历史与全局提示由 App 装配；宿主只渲染 Canvas，必须补上。 */}
        <Suspense fallback={null}>
          <AINodeDialog />
        </Suspense>
        <Suspense fallback={null}>
          <OutputHistoryPanel />
        </Suspense>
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
