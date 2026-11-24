import { useEffect } from 'react';

function isEditingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

/** Delete/Backspace 删除当前选中连线；节点只能从 Inspector/卡片按钮删除。 */
export function useCanvasHotkeys(selectedEdgeId: string | null, onDeleteEdge: (edgeId: string) => void): void {
  useEffect(() => {
    if (!selectedEdgeId) return;
    const handler = (event: KeyboardEvent): void => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      if (isEditingTarget(event.target)) return;
      event.preventDefault();
      onDeleteEdge(selectedEdgeId);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onDeleteEdge, selectedEdgeId]);
}
