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

installAbortSignalCompatibility();
initializeIconCache();

const params = new URLSearchParams(window.location.search);
const starmixProjectId = params.get('projectId') || 'default';
const starmixProjectName = params.get('projectName') || '未命名项目';
const mappingKey = `starmix.canvasProject.${starmixProjectId}`;
const AINodeDialog = lazy(() => import('../src/components/nodes/AINodeDialog'));
const OutputHistoryPanel = lazy(() => import('../src/components/OutputHistoryPanel'));

let bootPromise: Promise<void> | null = null;

function ensureBoot(): Promise<void> {
  bootPromise ??= bootstrap();
  return bootPromise;
}

async function bootstrap(): Promise<void> {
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
    return;
  }

  const canvasId = await state.createProject(`Starmix · ${starmixProjectName}`);
  if (!canvasId) {
    const current = useAppStore.getState();
    // 自检把状态摊开方便定位；正式界面只说失败，不暴露内部标志。
    throw new Error(params.get('qa') === '1'
      ? `无法创建画布项目（creating=${current.isCreatingProject} returning=${current.isReturningToStartPage} load=${current.projectLoadStatus} projects=${current.projects.length}）`
      : '无法创建画布项目');
  }
  window.localStorage.setItem(mappingKey, canvasId);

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

function Host() {
  useAutoSave();
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');

  const start = (fresh: boolean) => {
    if (fresh) {
      window.localStorage.removeItem(mappingKey);
      bootPromise = null;
    }
    setPhase('loading');
    setMessage('');
    ensureBoot().then(
      () => setPhase('ready'),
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
