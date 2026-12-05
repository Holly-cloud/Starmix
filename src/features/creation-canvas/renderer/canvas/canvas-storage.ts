import { useAppStore } from '@canvas/store/useAppStore';
import { applyAppearanceTheme } from '@canvas/services/appearance/appearanceRuntime';
import { getAppearanceForConfig } from '@canvas/services/appearance/appearanceMigration';
import { starmixCanvasApi } from '../host/access';
import { clearBindings } from './canvas-bindings';

const STORAGE_VERSION_KEY = 'starmix.canvasStorageVersion';
const STORAGE_VERSION = '2';
const LEGACY_MAPPING_PREFIXES = ['starmix.canvasProject.', 'starmix.canvasEpisode.'];

/** 初始化画布文档存储与主题；只跑一次，由 prepareCanvasStorage 统一调度。 */
export async function initCanvasStore(): Promise<void> {
  const store = useAppStore.getState();
  await store.initFromDb();
  applyAppearanceTheme(getAppearanceForConfig(useAppStore.getState().config));
}

let preparePromise: Promise<void> | null = null;

/** 首页与直开画布都先走这里：确保存储就绪，并把旧模型的画布一次性清空。 */
export function prepareCanvasStorage(): Promise<void> {
  preparePromise ??= migrateLegacyCanvasStorage().catch((error: unknown) => {
    preparePromise = null;
    throw error;
  });
  return preparePromise;
}

async function migrateLegacyCanvasStorage(): Promise<void> {
  await initCanvasStore();
  if (window.localStorage.getItem(STORAGE_VERSION_KEY) === STORAGE_VERSION) return;

  const store = useAppStore.getState();
  const released = await store.returnToStartPage();
  if (!released) throw new Error('当前画布保存失败，暂时无法整理旧画布');
  await store.refreshProjectCatalog().catch(() => undefined);

  const ids = useAppStore.getState().projects
    .filter((project) => project.id !== 'default')
    .map((project) => project.id);
  for (const id of ids) {
    try {
      await useAppStore.getState().deleteProject(id);
    } catch {
      // 删不掉时下面按 projects 实际状态统计，不在这里中断整次迁移。
    }
  }
  const failed = ids.filter((id) => useAppStore.getState().projects.some((project) => project.id === id));

  for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
    const key = window.localStorage.key(index);
    if (key && LEGACY_MAPPING_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      window.localStorage.removeItem(key);
    }
  }
  clearBindings();
  window.localStorage.setItem(STORAGE_VERSION_KEY, STORAGE_VERSION);

  if (failed.length) {
    console.warn(`[画布] ${failed.length} 份旧画布未能删除，已按普通画布保留，可在首页手动删除`);
    return;
  }
  await starmixCanvasApi()?.clearCanvasMedia?.().catch(() => undefined);
}
