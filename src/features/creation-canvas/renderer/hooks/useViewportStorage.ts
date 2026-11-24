import { useCallback } from 'react';

const PREFIX = 'starmix.creation-canvas.viewport.';

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export function useViewportStorage(canvasId: string | null) {
  const read = useCallback((): CanvasViewport | null => {
    if (!canvasId) return null;
    try {
      const raw = localStorage.getItem(PREFIX + canvasId);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CanvasViewport>;
      if (
        typeof parsed.x !== 'number' ||
        typeof parsed.y !== 'number' ||
        typeof parsed.zoom !== 'number' ||
        !Number.isFinite(parsed.x) ||
        !Number.isFinite(parsed.y) ||
        !Number.isFinite(parsed.zoom)
      ) {
        return null;
      }
      return {
        x: parsed.x,
        y: parsed.y,
        zoom: Math.min(1.6, Math.max(0.2, parsed.zoom)),
      };
    } catch {
      return null;
    }
  }, [canvasId]);

  const write = useCallback(
    (viewport: CanvasViewport): void => {
      if (!canvasId) return;
      try {
        localStorage.setItem(PREFIX + canvasId, JSON.stringify(viewport));
      } catch {
        // localStorage 不可用时只影响视口记忆，不影响画布
      }
    },
    [canvasId],
  );

  return { read, write };
}
