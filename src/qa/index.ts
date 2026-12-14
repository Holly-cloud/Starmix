// 界面自检调度：流程名 → 执行函数。STARMIX_QA 取值保持不变，
// scripts/qa/*.mjs 外部脚本只认流程名，不认这里的文件布局。
import type { BrowserWindow } from 'electron';
import { runExtractQa } from '../features/assets/qa/extract';
import { runImageGenQa } from '../features/assets/qa/image-gen';
import { runAssetBriefQa } from '../features/assets/qa/asset-brief';
import { runPromptRegenQa } from '../features/assets/qa/prompt-regen';
import { runShotsCanvasQa } from '../features/canvas/qa/shots-canvas';
import { runAiCanvasQa } from '../features/canvas/qa/ai-canvas';
import { runCanvasBriefQa, runCanvasEmptyQa, runCanvasQa } from '../features/film/qa/canvas';
import {
  runVideoDiagQa,
  runVideoFramesQa,
  runVideoPlayQa,
  runVideoStallQa,
} from '../features/film/qa/video';
import { runShotsBindQa, runShotsExportQa, runShotsQa } from '../features/storyboard/qa/shots';
import { runSplitEmptyQa, runSplitQa, runSplitSetsQa, runSplitWriteQa } from '../features/storyboard/qa/split';
import { runSplitModesQa } from '../features/storyboard/qa/split-modes';
import { runImportQa } from '../features/writing/qa/import';
import { runProjectQa } from '../features/writing/qa/project';
import { runScreenplayQa, runScriptQa } from '../features/writing/qa/script';
import {
  runComfyQa,
  runComfyRealQa,
  runConfigQa,
  runH3SkillQa,
  runResetCheckQa,
  runResetLiveQa,
  runResetQa,
  runUpdateQa,
  runWuxiQa,
} from './flows/platform';
import {
  dropQaProviders,
  runLlmMonitorQa,
  runRailAnimQa,
  runSettingsAddQa,
  runSettingsTabQa,
  runTasksQa,
  runThemeQa,
} from './flows/shell';

type QaRunner = (window: BrowserWindow) => Promise<void>;

const FLOWS: Record<string, QaRunner> = {
  import: (window) => runImportQa(window),
  'import-apply': (window) => runImportQa(window, true),
  'script-save': (window) => runScriptQa(window),
  'extract-apply': (window) => runExtractQa(window),
  'asset-gen': (window) => runImageGenQa(window),
  'asset-brief': (window) => runAssetBriefQa(window),
  canvas: (window) => runCanvasQa(window),
  'canvas-cancel': (window) => runCanvasQa(window, 'cancel'),
  'canvas-brief': (window) => runCanvasBriefQa(window),
  'canvas-empty': (window) => runCanvasEmptyQa(window),
  'ai-canvas': () => runAiCanvasQa(),
  'shots-canvas': () => runShotsCanvasQa(),
  'video-play': (window) => runVideoPlayQa(window),
  'video-diag': (window) => runVideoDiagQa(window),
  'video-frames': (window) => runVideoFramesQa(window),
  'video-stall': (window) => runVideoStallQa(window),
  'config-test': (window) => runConfigQa(window),
  wuxi: () => runWuxiQa(),
  comfy: () => runComfyQa(),
  'comfy-real': (window) => runComfyRealQa(window),
  'h3-skill': (window) => runH3SkillQa(window),
  project: (window) => runProjectQa(window),
  'settings-tab': (window) => runSettingsTabQa(window, process.env['STARMIX_SETTINGS_TAB'] ?? '模型服务'),
  'reset-live': (window) => runResetLiveQa(window),
  'app-reset': (window) => runResetQa(window),
  'app-reset-check': (window) => runResetCheckQa(window),
  'settings-add': (window) => runSettingsAddQa(window),
  'shots-save': (window) => runShotsQa(window),
  'shots-sets': (window) => runSplitSetsQa(window),
  'shots-write': (window) => runSplitWriteQa(window),
  'shots-bind': (window) => runShotsBindQa(window),
  'shots-export': () => runShotsExportQa(),
  screenplay: (window) => runScreenplayQa(window),
  'screenplay-progress': (window) => runScreenplayQa(window, 'progress'),
  'screenplay-fallback': (window) => runScreenplayQa(window, 'fallback'),
  'screenplay-timeout': (window) => runScreenplayQa(window, 'timeout'),
  'shots-split-empty': (window) => runSplitEmptyQa(window),
  'shots-split-screenplay': (window) => runSplitQa(window, false, true),
  'shots-split-modes': () => runSplitModesQa(),
  'shots-split-modes-ui': (window) => runSplitQa(window, false, false, true),
  'shots-split-badjson': (window) => runSplitQa(window, false, false, false, true),
  'shots-split-custom': (window) => runSplitQa(window, false, false, false, false, '所有镜头都用固定机位，不要推拉'),
  'prompt-regen': (window) => runPromptRegenQa(window),
  'rail-anim': (window) => runRailAnimQa(window),
  theme: (window) => runThemeQa(window),
  'llm-monitor': (window) => runLlmMonitorQa(window),
  'update-check': (window) => runUpdateQa(window),
  'shots-split': (window) => runSplitQa(window, false),
  'shots-split-apply': (window) => runSplitQa(window, true),
  'tasks-running': (window) => runTasksQa(window),
};

export async function runQaFlow(window: BrowserWindow, flow: string): Promise<void> {
  await FLOWS[flow]?.(window);
}

/** 自检进程里，主窗口一打开就落到对应页面。 */
export function initialViewForQa(flow: string | undefined): string | undefined {
  if (!flow) return undefined;
  if (flow === 'tasks-running') return 'tasks';
  if (flow === 'import' || flow === 'import-apply') return 'import';
  if (flow === 'script-save') return 'script';
  if (flow === 'extract-apply' || flow === 'asset-gen' || flow === 'asset-brief') return 'assets';
  if (['config-test', 'prompt-edit', 'settings-tab', 'settings-add', 'update-check', 'app-reset', 'app-reset-check', 'reset-live'].includes(flow)) return 'settings';
  if (flow.startsWith('screenplay')) return 'script';
  if (flow.startsWith('shots-') && flow !== 'shots-canvas') return 'shots';
  if (['canvas', 'canvas-cancel', 'canvas-brief', 'canvas-empty', 'video-play', 'video-diag', 'video-frames', 'video-stall'].includes(flow)) return 'canvas';
  return undefined;
}

export { dropQaProviders };
