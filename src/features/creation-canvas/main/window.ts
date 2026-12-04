import { openAiCanvasWindow } from './ai-canvas-window';

/**
 * 创作画布独立窗口：统一由 AI Canvas 宿主承载。
 * 旧画布窗口已在迁移完成后停用，旧数据仍保留在 SQLite 供首次迁移读取。
 */
export function openCreationCanvasWindow(projectId: string): void {
  openAiCanvasWindow(projectId);
}
