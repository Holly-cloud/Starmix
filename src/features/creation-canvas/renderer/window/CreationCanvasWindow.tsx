import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { CreationCanvasEdge, CreationCanvasNode } from '../../../../platform/contract';
import { messageOf } from '@/lib/errors';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CreationCanvasProvider, type CreationCanvasActions } from '../CreationCanvasContext';
import { CanvasHeader } from './CanvasHeader';
import { CreationFlow } from '../board/CreationFlow';
import { useCanvasHotkeys } from '../hooks/useCanvasHotkeys';
import { useCanvasPersistence } from '../hooks/useCanvasPersistence';
import { applyPositions } from '../model/adapter';
import { canConnect } from '../model/graph';
import { layoutCreationNodes } from '../model/layout';
import { validateEdgeStructure } from '../../../../platform/canvas/edge-rules.mjs';
import { videoModelOf } from '../../../../platform/video/models.mjs';
import {
  EDGE_LIMIT,
  GENERATOR_NODE_HEIGHT,
  NODE_LIMIT,
  NODE_WIDTH,
  nodeData,
  textData,
  type CanvasSelection,
  type CreationFlowInstance,
  type CreationFlowNode,
} from '../model/types';

function WindowState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: JSX.Element;
}): JSX.Element {
  return (
    <div className="flex h-screen items-center justify-center bg-background p-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        {action && <CardContent>{action}</CardContent>}
      </Card>
    </div>
  );
}

export function CreationCanvasWindow({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}): JSX.Element {
  const canvas = useCanvasPersistence(projectId);
  const {
    document,
    documentRef,
    commit,
    replace,
    flush,
    loading,
    error,
    setError,
    saving,
    dirty,
    assets,
    versions,
    segments,
    providers,
    videoProviderId,
    progress,
    reload,
    refreshAssets,
  } = canvas;

  const [selection, setSelection] = useState<CanvasSelection>(null);
  const [busyNodes, setBusyNodes] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  /** 窗口内轻量确认浮层：替代两处原生 window.confirm */
  const [confirmRequest, setConfirmRequest] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
  } | null>(null);
  const confirmResolver = useRef<((ok: boolean) => void) | null>(null);
  const flowRef = useRef<CreationFlowInstance | null>(null);

  const askConfirm = useCallback(
    (request: { title: string; message: string; confirmLabel: string; danger?: boolean }): Promise<boolean> =>
      new Promise((resolve) => {
        confirmResolver.current = resolve;
        setConfirmRequest(request);
      }),
    [],
  );

  const settleConfirm = useCallback((ok: boolean): void => {
    const resolve = confirmResolver.current;
    confirmResolver.current = null;
    setConfirmRequest(null);
    resolve?.(ok);
  }, []);

  useEffect(() => {
    if (!confirmRequest) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') settleConfirm(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmRequest, settleConfirm]);

  const fail = useCallback((cause: unknown): void => setError(messageOf(cause)), [setError]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const editNode = useCallback(
    (nodeId: string, patch: Record<string, unknown>): void => {
      const current = documentRef.current;
      if (!current) return;
      const target = current.nodes.find((node) => node.id === nodeId);
      if (!target) return;
      if (busyNodes.has(nodeId) || target.runs.some((run) => run.status === 'running' || run.status === 'queued')) {
        return;
      }
      commit({
        ...current,
        nodes: current.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const data = { ...nodeData(node), ...patch };
          const title =
            typeof data.title === 'string' && data.title.trim()
              ? data.title.trim().slice(0, 120)
              : node.kind === 'image'
                ? '图片生成'
                : node.kind === 'video'
                  ? '视频生成'
                  : node.kind === 'asset_image'
                    ? '图片素材'
                    : '本地图片';
          return { ...node, title, data };
        }),
      });
    },
    [busyNodes, commit, documentRef],
  );

  const addGenerator = useCallback(
    (kind: 'image' | 'video'): void => {
      const current = documentRef.current;
      if (!current) return;
      if (current.nodes.length >= NODE_LIMIT) {
        setError('画布最多容纳 200 个节点');
        return;
      }
      const count = current.nodes.length;
      const title = kind === 'image' ? '图片生成' : '视频生成';
      const node: CreationCanvasNode = {
        id: `ccn_${crypto.randomUUID()}`,
        kind,
        x: 120 + (count % 4) * (NODE_WIDTH + 120),
        y: 170 + Math.floor(count / 4) * 680,
        data: {
          title,
          prompt: '',
          aspectRatio: '16:9',
          ...(kind === 'image' ? { imageSize: '1K' } : { durationSeconds: 5 }),
        },
        title,
        subtitle: kind === 'image' ? '16:9' : '5 秒',
        previewUrl: null,
        selectedRunId: null,
        isStale: false,
        runs: [],
      };
      commit({ ...current, nodes: [...current.nodes, node] });
      setSelection({ type: 'node', id: node.id });
      window.setTimeout(() => {
        void flowRef.current?.setCenter(node.x + NODE_WIDTH / 2, node.y + GENERATOR_NODE_HEIGHT / 2, {
          zoom: 1,
          duration: 300,
        });
      }, 0);
    },
    [commit, documentRef, setError],
  );

  const addAsset = useCallback(
    (assetId: string): void => {
      const current = documentRef.current;
      const asset = assets.find((item) => item.id === assetId);
      if (!current || !asset) return;
      if (current.nodes.length >= NODE_LIMIT) {
        setError('画布最多容纳 200 个节点');
        return;
      }
      const count = current.nodes.length;
      const node: CreationCanvasNode = {
        id: `ccn_${crypto.randomUUID()}`,
        kind: 'asset_image',
        x: 80 + (count % 4) * (NODE_WIDTH + 100),
        y: 120 + Math.floor(count / 4) * 680,
        data: {
          title: asset.name,
          imageId: asset.imageId,
          assetId: asset.assetId,
          assetType: asset.assetType,
          versionId: asset.versionId,
          versionLabel: asset.versionLabel,
          filePath: asset.filePath,
        },
        title: asset.name,
        subtitle: `${asset.assetType} · ${asset.versionLabel}`,
        previewUrl: asset.imageUrl,
        selectedRunId: null,
        isStale: false,
        runs: [],
      };
      commit({ ...current, nodes: [...current.nodes, node] });
      setSelection({ type: 'node', id: node.id });
      window.setTimeout(() => {
        void flowRef.current?.setCenter(node.x + NODE_WIDTH / 2, node.y + 180, { zoom: 1, duration: 300 });
      }, 0);
    },
    [assets, commit, documentRef, setError],
  );

  const addLocalImages = useCallback(async (): Promise<void> => {
    const current = documentRef.current;
    if (!current) return;
    if (current.nodes.length >= NODE_LIMIT) {
      setError('画布最多容纳 200 个节点');
      return;
    }
    setError(null);
    try {
      await flush();
      const next = await window.starmix.addCreationCanvasImages(projectId, current.id);
      replace(next);
      window.setTimeout(() => {
        void flowRef.current?.fitView({ padding: 0.2, duration: 300 });
      }, 0);
    } catch (cause) {
      fail(cause);
    }
  }, [documentRef, fail, flush, projectId, replace, setError]);

  const removeNode = useCallback(
    (node: CreationCanvasNode): void => {
      const current = documentRef.current;
      if (!current) return;
      if (node.runs.length) {
        setError('保留生成历史的节点不能删除；结果仍可回看或另建节点');
        return;
      }
      commit({
        ...current,
        nodes: current.nodes.filter((item) => item.id !== node.id),
        edges: current.edges.filter((edge) => edge.source !== node.id && edge.target !== node.id),
      });
      setSelection((currentSelection) =>
        currentSelection?.type === 'node' && currentSelection.id === node.id ? null : currentSelection,
      );
    },
    [commit, documentRef, setError],
  );

  const removeEdge = useCallback(
    (edgeId: string): void => {
      const current = documentRef.current;
      if (!current) return;
      commit({ ...current, edges: current.edges.filter((edge) => edge.id !== edgeId) });
      setSelection((currentSelection) =>
        currentSelection?.type === 'edge' && currentSelection.id === edgeId ? null : currentSelection,
      );
    },
    [commit, documentRef],
  );

  const connectNodes = useCallback(
    (source: string, target: string): void => {
      const current = documentRef.current;
      if (!current) return;
      if (current.edges.length >= EDGE_LIMIT) {
        setError('画布连线数量超出上限');
        return;
      }
      const check = canConnect(source, target, current.nodes, current.edges);
      if (!check.ok) {
        setError(check.reason);
        return;
      }
      commit({
        ...current,
        edges: [
          ...current.edges,
          {
            id: `ce_${crypto.randomUUID()}`,
            source,
            target,
            position: Math.max(-1, ...current.edges.map((edge) => edge.position)) + 1,
            slot: check.slot,
          },
        ],
      });
    },
    [commit, documentRef, setError],
  );

  const setEdgeSlot = useCallback(
    (edgeId: string, slot: CreationCanvasEdge['slot']): void => {
      const current = documentRef.current;
      if (!current) return;
      if (!current.edges.some((edge) => edge.id === edgeId)) return;
      const edges = current.edges.map((edge) => (edge.id === edgeId ? { ...edge, slot } : edge));
      const kindOf = (id: string): string | null => current.nodes.find((node) => node.id === id)?.kind ?? null;
      const problem = validateEdgeStructure(edges, kindOf);
      if (problem) {
        setError(problem);
        return;
      }
      commit({ ...current, edges });
    },
    [commit, documentRef, setError],
  );

  const moveNodes = useCallback(
    (flowNodes: CreationFlowNode[]): void => {
      const current = documentRef.current;
      if (!current) return;
      const next = applyPositions(current, flowNodes);
      if (next) commit(next);
    },
    [commit, documentRef],
  );

  const autoLayout = useCallback(async (): Promise<void> => {
    const current = documentRef.current;
    if (!current || current.nodes.length < 2) return;
    const confirmed = await askConfirm({
      title: '按依赖关系重新排列所有节点？',
      message: '只调整节点位置与连线走向，不改动提示词、参数和已有结果。',
      confirmLabel: '重新排列',
    });
    if (!confirmed) return;
    commit({ ...current, nodes: layoutCreationNodes(current.nodes, current.edges) });
    window.setTimeout(() => {
      void flowRef.current?.fitView({ padding: 0.2, duration: 300 });
    }, 0);
  }, [askConfirm, commit, documentRef]);

  const runNode = useCallback(
    async (node: CreationCanvasNode): Promise<void> => {
      const current = documentRef.current;
      if (!current || busyNodes.has(node.id)) return;
      const hasInput = current.edges.some((edge) => edge.target === node.id);
      // 视频节点的模型已在能力表里核实过就不再打扰；图片节点与未登记的模型仍要确认
      const provider =
        providers.find((item) => item.id === textData(node, 'providerId')) ??
        providers.find((item) => item.id === videoProviderId) ??
        providers.find((item) => item.kind === 'video');
      const knownVideoModel =
        node.kind === 'video' &&
        (provider?.params.videoBackend ?? 'api') === 'api' &&
        Boolean(videoModelOf(textData(node, 'model') || provider?.model || ''));
      const acknowledge =
        hasInput && !knownVideoModel
          ? await askConfirm({
              title: '确认这些参考图能被当前服务接受？',
              message: '图片参考能力因模型而异。请核实当前服务支持这些输入图片，再继续生成。',
              confirmLabel: '已核实，开始生成',
            })
          : false;
      if (hasInput && !knownVideoModel && !acknowledge) return;
      setError(null);
      setBusyNodes((existing) => new Set(existing).add(node.id));
      try {
        await flush();
        const updated = await window.starmix.runCreationCanvasNode(projectId, current.id, node.id, acknowledge);
        replace(updated);
      } catch (cause) {
        fail(cause);
        try {
          replace(await window.starmix.getCreationCanvas(projectId));
        } catch {
          // 保留原始生成错误
        }
      } finally {
        setBusyNodes((existing) => {
          const next = new Set(existing);
          next.delete(node.id);
          return next;
        });
      }
    },
    [askConfirm, busyNodes, documentRef, fail, flush, projectId, providers, replace, setError, videoProviderId],
  );

  const transformPrompt = useCallback(
    async (node: CreationCanvasNode): Promise<string | null> => {
      const current = documentRef.current;
      if (!current || busyNodes.has(node.id)) return null;
      setError(null);
      setBusyNodes((existing) => new Set(existing).add(node.id));
      try {
        await flush();
        const updated = await window.starmix.transformCreationCanvasPrompt(projectId, current.id, node.id);
        replace(updated);
        const fresh = updated.nodes.find((item) => item.id === node.id);
        const text = fresh && typeof nodeData(fresh).h3Prompt === 'string' ? String(nodeData(fresh).h3Prompt) : '';
        return text || null;
      } catch (cause) {
        fail(cause);
        return null;
      } finally {
        setBusyNodes((existing) => {
          const next = new Set(existing);
          next.delete(node.id);
          return next;
        });
      }
    },
    [busyNodes, documentRef, fail, flush, projectId, replace, setError],
  );

  const cancelRun = useCallback(
    async (node: CreationCanvasNode): Promise<void> => {
      const run = node.runs.find((item) => item.status === 'running' || item.status === 'queued');
      if (!run) return;
      try {
        await window.starmix.cancelCreationCanvasRun(run.jobId);
      } catch (cause) {
        fail(cause);
      }
    },
    [fail],
  );

  const selectRun = useCallback(
    (node: CreationCanvasNode, runId: string): void => editNode(node.id, { selectedRunId: runId }),
    [editNode],
  );

  const saveImage = useCallback(
    async (node: CreationCanvasNode): Promise<void> => {
      const current = documentRef.current;
      if (!current || !node.selectedRunId) return;
      const versionId = textData(node, 'saveVersionId') || versions.find((item) => !item.isLocked)?.versionId;
      if (!versionId) {
        setError('项目里没有可保存图片的造型版本，请先创建或解锁一个造型');
        return;
      }
      try {
        await window.starmix.saveCreationCanvasImage(projectId, current.id, node.id, node.selectedRunId, versionId);
        setNotice('图片已保存到资产造型');
        await refreshAssets();
      } catch (cause) {
        fail(cause);
      }
    },
    [documentRef, fail, projectId, refreshAssets, setError, versions],
  );

  const saveVideo = useCallback(
    async (node: CreationCanvasNode): Promise<void> => {
      const current = documentRef.current;
      if (!current || !node.selectedRunId) return;
      const segmentId = textData(node, 'saveSegmentId') || segments[0]?.id;
      if (!segmentId) {
        setError('项目里还没有分镜段，先到任一集的分镜页创建分镜');
        return;
      }
      try {
        await window.starmix.saveCreationCanvasVideo(projectId, current.id, node.id, node.selectedRunId, segmentId);
        setNotice('视频已绑定到分镜段');
      } catch (cause) {
        fail(cause);
      }
    },
    [documentRef, fail, projectId, segments, setError],
  );

  const downloadNode = useCallback(
    async (node: CreationCanvasNode): Promise<void> => {
      const current = documentRef.current;
      if (!current) return;
      try {
        const target = await window.starmix.downloadCreationCanvasNode(projectId, current.id, node.id);
        setNotice(`已下载到 ${target}`);
      } catch (cause) {
        fail(cause);
      }
    },
    [documentRef, fail, projectId],
  );

  const handleSelectionChange = useCallback((next: CanvasSelection): void => {
    setSelection((current) => {
      if (current?.type === next?.type && current?.id === next?.id) return current;
      return next;
    });
  }, []);

  const runningCount = useMemo(
    () =>
      document?.nodes.filter((node) =>
        node.runs.some((run) => run.status === 'running' || run.status === 'queued'),
      ).length ?? 0,
    [document],
  );

  useCanvasHotkeys(selection?.type === 'edge' ? selection.id : null, removeEdge);

  const actions = useMemo<CreationCanvasActions>(
    () => ({
      document: document as NonNullable<typeof document>,
      assets,
      versions,
      segments,
      providers,
      videoProviderId,
      progress,
      busyNodes,
      editNode,
      removeNode,
      runNode,
      transformPrompt,
      cancelRun,
      selectRun,
      saveImage,
      saveVideo,
      downloadNode,
      removeEdge,
      setEdgeSlot,
      incomingEdges: (nodeId) => (document?.edges ?? []).filter((edge) => edge.target === nodeId),
    }),
    [
      document,
      assets,
      versions,
      segments,
      providers,
      videoProviderId,
      progress,
      busyNodes,
      editNode,
      removeNode,
      runNode,
      transformPrompt,
      cancelRun,
      selectRun,
      saveImage,
      saveVideo,
      downloadNode,
      removeEdge,
      setEdgeSlot,
    ],
  );

  if (loading) {
    return <WindowState title="正在打开创作画布" description="正在读取节点、素材与生成服务配置…" />;
  }
  if (!document) {
    return (
      <WindowState
        title="画布读取失败"
        description={error ?? '请重试'}
        action={<Button onClick={() => void reload()}>重新加载</Button>}
      />
    );
  }

  const empty =
    document.nodes.length === 0 ? (
      <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
        <Card className="pointer-events-auto w-full max-w-sm text-center">
          <CardHeader>
            <CardTitle>开始搭建创作画布</CardTitle>
            <CardDescription>在画布空白处右键，选择新建图片生成、视频生成、导入本地图片或从资产库添加。</CardDescription>
          </CardHeader>
        </Card>
      </div>
    ) : null;

  return (
    <ReactFlowProvider>
      <CreationCanvasProvider value={actions}>
        <div className="flex h-screen min-h-0 flex-col bg-background text-foreground">
          <CanvasHeader
            projectName={projectName}
            canvasName={document.name}
            saving={saving}
            dirty={dirty}
            runningCount={runningCount}
            nodeCount={document.nodes.length}
            edgeCount={document.edges.length}
            onAutoLayout={autoLayout}
          />

          {(error || notice) && (
            <div
              role="status"
              className={
                error
                  ? 'mx-4 mt-2 flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive'
                  : 'mx-4 mt-2 flex items-center justify-between gap-3 rounded-md border border-border bg-muted/60 px-3 py-2 text-sm text-muted-foreground'
              }
            >
              <span className="min-w-0 break-all">{error ?? notice}</span>
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                }}
              >
                知道了
              </Button>
            </div>
          )}

          <div className="flex min-h-0 flex-1">
            <CreationFlow
              document={document}
              progress={progress}
              selection={selection}
              instanceRef={flowRef}
              empty={empty}
              assets={assets}
              onSelectionChange={handleSelectionChange}
              onMoveNodes={moveNodes}
              onConnectNodes={connectNodes}
              onCreateImage={() => addGenerator('image')}
              onCreateVideo={() => addGenerator('video')}
              onImport={() => void addLocalImages()}
              onAddAsset={addAsset}
            />
          </div>

          {confirmRequest && (
            <div
              className="creation-confirm__overlay"
              role="dialog"
              aria-modal="true"
              aria-label={confirmRequest.title}
            >
              <div className="creation-confirm">
                <h2 className="creation-confirm__title">{confirmRequest.title}</h2>
                <p className="creation-confirm__msg">{confirmRequest.message}</p>
                <div className="creation-confirm__actions">
                  <Button variant="ghost" size="sm" onClick={() => settleConfirm(false)}>
                    取消
                  </Button>
                  <Button
                    variant={confirmRequest.danger ? 'destructive' : 'default'}
                    size="sm"
                    onClick={() => settleConfirm(true)}
                  >
                    {confirmRequest.confirmLabel}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </CreationCanvasProvider>
    </ReactFlowProvider>
  );
}
