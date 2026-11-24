import { useCallback, useRef, useState } from 'react';
import type { CreationCanvasDocument } from '../../../../platform/contract';

export interface CanvasDocumentUpdateOptions {
  dirty?: boolean;
  bumpRevision?: boolean;
}

/**
 * 创作画布文档的唯一内存态。
 * 所有本地修改都从这里进入 React Flow，保证 revision/dirty 与保存竞态判断一致。
 */
export function useCanvasDocument() {
  const [document, setDocument] = useState<CreationCanvasDocument | null>(null);
  const documentRef = useRef<CreationCanvasDocument | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const revisionRef = useRef(0);
  const initializedRef = useRef(false);

  const update = useCallback((next: CreationCanvasDocument, options: CanvasDocumentUpdateOptions = {}): void => {
    const { dirty: markDirty = false, bumpRevision = true } = options;
    documentRef.current = next;
    setDocument(next);
    if (bumpRevision) revisionRef.current += 1;
    if (markDirty) setDirty(true);
  }, []);

  const commit = useCallback(
    (next: CreationCanvasDocument): void =>
      update({ ...next, updatedAt: Date.now() }, { dirty: true, bumpRevision: true }),
    [update],
  );

  const replace = useCallback(
    (next: CreationCanvasDocument): void => update(next, { dirty: false, bumpRevision: false }),
    [update],
  );

  return {
    document,
    documentRef,
    dirty,
    setDirty,
    saving,
    setSaving,
    revisionRef,
    initializedRef,
    update,
    commit,
    replace,
  };
}
