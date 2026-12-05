import type { CanvasProject } from '@canvas/types';
import type { NativeProjectViewItem } from '@canvas/store/nativeProjectView';
import { useAppStore } from '@canvas/store/useAppStore';
import type { StarmixCanvasSummary } from './canvas-catalog';

/**
 * 画布文档摘要：首页卡片要显示的名字、更新时间与缩略图。
 *
 * 缩略图不是目录摘要的一部分：新结构把派生预览单独存一份，所以要按画布 id 再读一次。
 */
export async function listCanvasSummaries(): Promise<StarmixCanvasSummary[]> {
  const projects = useAppStore.getState().projects as CanvasProject[];
  const covers: Array<{ projectId: string; canvasId: string }> = [];

  for (const project of projects) {
    if (project.snapshot) continue;
    const binding = (project as Partial<NativeProjectViewItem>).nativeView;
    if (binding?.canvasId) covers.push({ projectId: binding.projectId, canvasId: binding.canvasId });
  }

  const snapshots = new Map<string, string>();
  if (covers.length) {
    const { readNativeCanvasPreviews } = await import('@canvas/services/indexedDb/nativeProjectRepository');
    const previews = await readNativeCanvasPreviews(covers);
    for (const [canvasId, preview] of previews) {
      if (preview.snapshot) snapshots.set(canvasId, preview.snapshot);
    }
  }

  return projects
    .filter((project) => project.id !== 'default')
    .map((project) => ({
      id: project.id,
      name: project.name,
      updatedAt: project.updatedAt,
      snapshot: project.snapshot ?? snapshots.get(project.id),
    }));
}
