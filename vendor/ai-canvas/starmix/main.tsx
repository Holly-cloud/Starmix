import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/index.css';
import Canvas from '../src/components/Canvas';
import Toast from '../src/components/Toast';
import { useAutoSave } from '../src/hooks/useAutoSave';
import { useAppStore } from '../src/store/useAppStore';
import { initializeIconCache } from '../src/services/iconCacheService';
import { applyAppearanceTheme } from '../src/services/appearance/appearanceRuntime';
import { getAppearanceForConfig } from '../src/services/appearance/appearanceMigration';
import { installAbortSignalCompatibility } from '../src/utils/abortSignalCompatibility';
import { seedLegacyCanvas, type LegacyCanvasDocument } from './legacy-migration';
import { applyCanvasSeed, type CanvasSeed } from './seed-canvas';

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
const mappingKey = starmixEpisodeId
  ? `starmix.canvasEpisode.${starmixEpisodeId}.${starmixSetId || 'default'}`
  : `starmix.canvasProject.${starmixProjectId}`;
const AINodeDialog = lazy(() => import('../src/components/nodes/AINodeDialog'));
const OutputHistoryPanel = lazy(() => import('../src/components/OutputHistoryPanel'));

interface SeedHostApi {
  getCanvasSeed?: (input: { episodeId: string; durationTarget: number; setId: string | null }) => Promise<CanvasSeed>;
  onCanvasSeedRefresh?: (handler: () => void) => () => void;
}

let bootPromise: Promise<SeedPlayback | null> | null = null;

/** 本集分镜按清单补进画布；已经铺过的节点原样保留 */
interface SeedPlayback {
  addedSegments: number;
  addedAssets: number;
  missing: number;
}

/** 本集分镜按清单补进画布；已经铺过的节点原样保留 */
async function seedFromShots(): Promise<SeedPlayback | null> {
  if (!starmixWantsSeed) return null;
  const host = (window as unknown as { starmixCanvas?: SeedHostApi }).starmixCanvas;
  if (!host?.getCanvasSeed) return null;
  const seed = await host.getCanvasSeed({
    episodeId: starmixEpisodeId,
    durationTarget: starmixDurationTarget,
    setId: starmixSetId || null,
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
  bootPromise ??= bootstrap();
  return bootPromise;
}

async function bootstrap(): Promise<SeedPlayback | null> {
  const store = useAppStore.getState();
  await store.initFromDb();
  applyAppearanceTheme(getAppearanceForConfig(useAppStore.getState().config));

  const state = useAppStore.getState();
  // 迁移自检用 fresh=1 跳过已有映射，每次都从空画布验证一遍迁移。
  const forceFresh = params.get('qa') === '1' && params.get('fresh') === '1';
  const mapped = forceFresh ? null : window.localStorage.getItem(mappingKey);
  if (mapped && state.projects.some((project) => project.id === mapped)) {
    if (state.currentProjectId !== mapped) await state.switchProject(mapped);
    if (useAppStore.getState().currentProjectId !== mapped) throw new Error('画布项目切换失败');
    // 重复点「送入画布」：只补新段与新资产，已有节点不动
    return seedFromShots();
  }

  const canvasName = starmixCanvasName || (starmixEpisodeId ? '本集分镜' : `Starmix · ${starmixProjectName}`);
  const canvasId = await state.createProject(canvasName);
  if (!canvasId) {
    const current = useAppStore.getState();
    // 自检把状态摊开方便定位；正式界面只说失败，不暴露内部标志。
    throw new Error(params.get('qa') === '1'
      ? `无法创建画布项目（creating=${current.isCreatingProject} returning=${current.isReturningToStartPage} load=${current.projectLoadStatus} projects=${current.projects.length}）`
      : '无法创建画布项目');
  }
  window.localStorage.setItem(mappingKey, canvasId);

  // 旧画布是项目级文档，集画布从空开始，不吃这份迁移
  if (!starmixEpisodeId) {
    const host = (window as unknown as {
      starmixCanvas?: { getLegacyCanvas?: (projectId: string) => Promise<LegacyCanvasDocument | null> };
    }).starmixCanvas;
    if (host?.getLegacyCanvas && useAppStore.getState().nodes.length === 0) {
      const legacy = await host.getLegacyCanvas(starmixProjectId).catch(() => null);
      if (legacy?.nodes?.length) {
        const count = seedLegacyCanvas(legacy);
        console.log('[starmix] 已迁移旧画布节点', count);
      }
    }
  }

  return seedFromShots();
}

function Host() {
  useAutoSave();
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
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
    start(false);
  }, []);

  // 窗口已经开着同一份画布时，主进程只会发一条刷新消息，不重载窗口。
  useEffect(() => {
    const host = (window as unknown as { starmixCanvas?: SeedHostApi }).starmixCanvas;
    if (!host?.onCanvasSeedRefresh) return;
    return host.onCanvasSeedRefresh(() => {
      void seedFromShots().then((playback) => {
        if (playback) setSeedPlayback(playback);
      });
    });
  }, []);

  // 清单落地时 Canvas 还没挂载，补节点后的适配与提示只能等就绪再做。
  useEffect(() => {
    if (phase !== 'ready' || !seedPlayback) return;
    const store = useAppStore.getState();
    store.showToast(`已铺 ${seedPlayback.addedSegments} 段 · ${seedPlayback.addedAssets} 张资产`, 'success');
    if (seedPlayback.missing > 0) {
      store.showToast(`${seedPlayback.missing} 个资产还没出图，没有导入`, 'info');
    }
    const fit = (): void => {
      window.dispatchEvent(new CustomEvent('canvas-fit-view', { detail: { source: 'user' } }));
    };
    const first = setTimeout(fit, 600);
    const second = setTimeout(fit, 1800);
    return () => {
      clearTimeout(first);
      clearTimeout(second);
    };
  }, [phase, seedPlayback]);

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
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => start(false)}>
              重试
            </button>
            <button type="button" className="ui-btn ui-btn--primary" onClick={() => start(true)}>
              新建空白画布
            </button>
          </div>
          <p className="mt-3 text-xs text-canvas-text-muted">新建空白画布不会删除已生成的项目，只会重新建立这份画布文档。</p>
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
      const { resolveMentionImageReferences } = await import('./mention-references');
      return resolveMentionImageReferences(prompt);
    },
    generate: async (nodeId: string) => {
      await ensureBoot();
      const { executeGeneration } = await import('../src/services/generationService');
      return executeGeneration(nodeId);
    },
  };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
