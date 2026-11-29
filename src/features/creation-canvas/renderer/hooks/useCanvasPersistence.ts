import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AssetVersionOption,
  CreationCanvasAssetOption,
  CreationCanvasProgress,
  CreationCanvasSegmentOption,
  ProviderView,
} from '../../../../platform/contract';
import { messageOf } from '../../../../renderer/src/lib/errors';
import { mergeServerRuns } from '../model/adapter';
import { nodeData } from '../model/types';
import { useCanvasDocument } from './useCanvasDocument';

const SAVE_DEBOUNCE_MS = 450;
const POLL_INTERVAL_MS = 2500;

export function useCanvasPersistence(projectId: string) {
  const state = useCanvasDocument();
  const {
    document,
    documentRef,
    dirty,
    setDirty,
    saving,
    setSaving,
    revisionRef,
    initializedRef,
    update,
    replace,
  } = state;

  const [assets, setAssets] = useState<CreationCanvasAssetOption[]>([]);
  const [versions, setVersions] = useState<AssetVersionOption[]>([]);
  const [segments, setSegments] = useState<CreationCanvasSegmentOption[]>([]);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [videoProviderId, setVideoProviderId] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, CreationCanvasProgress>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const saveTimer = useRef<number | null>(null);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const saveSeq = useRef(0);
  const loadSeq = useRef(0);
  const activeRef = useRef(true);

  const fail = useCallback((cause: unknown): void => setError(messageOf(cause)), []);

  const load = useCallback(async (): Promise<void> => {
    const sequence = loadSeq.current + 1;
    loadSeq.current = sequence;
    setLoading(true);
    setError(null);
    initializedRef.current = false;
    try {
      const [canvas, imageAssets, assetVersions, projectSegments, config] = await Promise.all([
        window.starmix.getCreationCanvas(projectId),
        window.starmix.listCreationCanvasAssets(projectId),
        window.starmix.listAssetVersions(projectId),
        window.starmix.listCreationCanvasSegments(projectId),
        window.starmix.getConfig(),
      ]);
      if (!activeRef.current || sequence !== loadSeq.current) return;
      replace(canvas);
      setAssets(imageAssets);
      setVersions(assetVersions);
      setSegments(projectSegments);
      setProviders(config.providers);
      setVideoProviderId(config.videoProviderId);
      initializedRef.current = true;
    } catch (cause) {
      if (activeRef.current && sequence === loadSeq.current) fail(cause);
    } finally {
      if (activeRef.current && sequence === loadSeq.current) setLoading(false);
    }
  }, [fail, initializedRef, projectId, replace]);

  useEffect(() => {
    activeRef.current = true;
    setDirty(false);
    void load();
    const unsubscribe = window.starmix.onCreationCanvasProgress((item) => {
      if (!activeRef.current || item.canvasId !== documentRef.current?.id) return;
      setProgress((current) => ({ ...current, [item.jobId]: item }));
      const current = documentRef.current;
      if (
        current &&
        !current.nodes.some((node) => node.runs.some((run) => run.jobId === item.jobId))
      ) {
        const next = {
          ...current,
          nodes: current.nodes.map((node) =>
            node.id === item.nodeId
              ? {
                  ...node,
                  runs: [
                    {
                      id: item.jobId,
                      jobId: item.jobId,
                      status: 'running' as const,
                      progress: item.progress,
                      prompt: String(nodeData(node).prompt ?? ''),
                      createdAt: Date.now(),
                      fileUrl: null,
                      missing: false,
                      error: null,
                      provider: '正在提交',
                    },
                    ...node.runs,
                  ],
                }
              : node,
          ),
        };
        // 进度占位只影响界面，不触发自动保存
        update(next, { dirty: false, bumpRevision: true });
      }
    });
    return () => {
      activeRef.current = false;
      unsubscribe();
    };
  }, [documentRef, load, setDirty, update]);

  useEffect(
    () => () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      const latest = documentRef.current;
      if (latest && initializedRef.current) {
        const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(latest));
        saveChain.current = task.then(() => undefined, () => undefined);
        void task.catch(() => undefined);
      }
    },
    [documentRef, initializedRef, projectId],
  );

  useEffect(() => {
    if (!document || !dirty || !initializedRef.current) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const revisionAtStart = revisionRef.current;
      const sequence = saveSeq.current + 1;
      saveSeq.current = sequence;
      setSaving(true);
      const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(document));
      saveChain.current = task.then(() => undefined, () => undefined);
      void task
        .then((saved) => {
          if (revisionRef.current !== revisionAtStart) return;
          if (saved.projectId !== projectId || documentRef.current?.id !== saved.id) return;
          replace(saved);
          setDirty(false);
        })
        .catch(fail)
        .finally(() => {
          if (saveSeq.current === sequence) setSaving(false);
        });
    }, SAVE_DEBOUNCE_MS);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, [document, dirty, fail, initializedRef, replace, revisionRef, setDirty, setSaving]);

  const hasRunningNodes = Boolean(
    document?.nodes.some((node) => node.runs.some((run) => run.status === 'running' || run.status === 'queued')),
  );

  useEffect(() => {
    if (!hasRunningNodes) return;
    const timer = window.setInterval(() => {
      const revisionAtStart = revisionRef.current;
      void window.starmix
        .getCreationCanvas(projectId)
        .then((fresh) => {
          const current = documentRef.current;
          if (!current || current.id !== fresh.id) return;
          if (!dirty && revisionRef.current === revisionAtStart) {
            replace(fresh);
            return;
          }
          update(mergeServerRuns(current, fresh), { dirty: false, bumpRevision: false });
        })
        .catch(fail);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [dirty, documentRef, fail, hasRunningNodes, projectId, replace, revisionRef, update]);

  const refreshAssets = useCallback(async (): Promise<void> => {
    setAssets(await window.starmix.listCreationCanvasAssets(projectId));
  }, [projectId]);

  const flush = useCallback(async (): Promise<void> => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const latest = documentRef.current;
    if (!latest || !initializedRef.current) return;
    const revisionAtStart = revisionRef.current;
    const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(latest));
    saveChain.current = task.then(() => undefined, () => undefined);
    const saved = await task;
    if (revisionRef.current === revisionAtStart && saved.projectId === projectId && documentRef.current?.id === saved.id) {
      replace(saved);
      setDirty(false);
    }
  }, [documentRef, initializedRef, projectId, replace, revisionRef, setDirty]);

  return {
    ...state,
    assets,
    versions,
    segments,
    providers,
    videoProviderId,
    progress,
    loading,
    error,
    setError,
    fail,
    flush,
    reload: load,
    refreshAssets,
    saving,
    dirty,
  };
}
