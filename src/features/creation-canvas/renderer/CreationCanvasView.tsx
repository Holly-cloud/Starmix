import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, PointerEvent as ReactPointerEvent } from 'react';
import type {
  AssetVersionOption,
  CreationCanvasAssetOption,
  CreationCanvasDocument,
  CreationCanvasEdge,
  CreationCanvasNode,
  CreationCanvasProgress,
  CreationCanvasSegmentOption,
  ProviderView,
} from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

const NODE_W = 310;
const CANVAS_W = 2600;
const CANVAS_H = 1800;

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

function nodeData(node: CreationCanvasNode): Record<string, unknown> {
  return node.data && typeof node.data === 'object' ? node.data : {};
}

function textData(node: CreationCanvasNode, key: string, fallback = ''): string {
  const value = nodeData(node)[key];
  return typeof value === 'string' ? value : fallback;
}

function compatible(source: CreationCanvasNode, target: CreationCanvasNode): boolean {
  return target.kind === 'image'
    ? source.kind === 'asset_image' || source.kind === 'local_image'
    : target.kind === 'video'
      ? source.kind === 'asset_image' || source.kind === 'local_image' || source.kind === 'image'
      : false;
}

function edgePath(edge: CreationCanvasEdge, nodes: CreationCanvasNode[]): string | null {
  const source = nodes.find((node) => node.id === edge.source);
  const target = nodes.find((node) => node.id === edge.target);
  if (!source || !target) return null;
  const x1 = source.x + NODE_W;
  const y1 = source.y + 82;
  const x2 = target.x;
  const y2 = target.y + 82;
  const bend = Math.max(70, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

function statusLabel(status: string): string {
  return status === 'succeeded' ? '完成' : status === 'failed' ? '失败' : status === 'cancelled' ? '已取消' : status === 'running' ? '生成中' : '排队中';
}

export function CreationCanvasView({
  projectId,
  projectName,
  onOpenAssets,
}: {
  projectId: string;
  projectName: string;
  onOpenAssets: () => void;
}): JSX.Element {
  const [document, setDocument] = useState<CreationCanvasDocument | null>(null);
  const [assets, setAssets] = useState<CreationCanvasAssetOption[]>([]);
  const [versions, setVersions] = useState<AssetVersionOption[]>([]);
  const [segments, setSegments] = useState<CreationCanvasSegmentOption[]>([]);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [progress, setProgress] = useState<Record<string, CreationCanvasProgress>>({});
  const [busyNodes, setBusyNodes] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const documentRef = useRef<CreationCanvasDocument | null>(null);
  const saveTimer = useRef<number | null>(null);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const initialized = useRef(false);

  const fail = (cause: unknown): void => setError(messageOf(cause));
  const updateDocument = useCallback((next: CreationCanvasDocument, markDirty = false): void => {
    documentRef.current = next;
    setDocument(next);
    if (markDirty) setDirty(true);
  }, []);

  useEffect(() => {
    let active = true;
    initialized.current = false;
    setDirty(false);
    setLoading(true);
    setError(null);
    Promise.all([
      window.starmix.getCreationCanvas(projectId),
      window.starmix.listCreationCanvasAssets(projectId),
      window.starmix.listAssetVersions(projectId),
      window.starmix.listCreationCanvasSegments(projectId),
      window.starmix.getConfig(),
    ]).then(([canvas, imageAssets, assetVersions, projectSegments, config]) => {
      if (!active) return;
      documentRef.current = canvas;
      setDocument(canvas);
      setAssets(imageAssets);
      setVersions(assetVersions);
      setSegments(projectSegments);
      setProviders(config.providers);
      initialized.current = true;
    }).catch((cause: unknown) => { if (active) fail(cause); })
      .finally(() => { if (active) setLoading(false); });
    const unsubscribe = window.starmix.onCreationCanvasProgress((item) => {
      if (!active || item.canvasId !== documentRef.current?.id) return;
      setProgress((current) => ({ ...current, [item.jobId]: item }));
      const current = documentRef.current;
      if (current && !current.nodes.some((node) => node.runs.some((run) => run.jobId === item.jobId))) {
        const next = { ...current, nodes: current.nodes.map((node) => node.id === item.nodeId ? {
          ...node,
          runs: [{ id: item.jobId, jobId: item.jobId, status: 'running' as const, progress: item.progress, prompt: String(nodeData(node).prompt ?? ''), createdAt: Date.now(), fileUrl: null, missing: false, error: null, provider: '正在提交' }, ...node.runs],
        } : node) };
        documentRef.current = next;
        setDocument(next);
      }
    });
    return () => { active = false; unsubscribe(); };
  }, [projectId]);

  useEffect(() => () => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    const latest = documentRef.current;
    if (latest && initialized.current) {
      const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(latest));
      saveChain.current = task.then(() => undefined, () => undefined);
      void task.catch(() => undefined);
    }
  }, [projectId]);

  useEffect(() => {
    if (!document || !dirty || !initialized.current) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      setSaving(true);
      const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(document));
      saveChain.current = task.then(() => undefined, () => undefined);
      void task
        .then((saved) => {
          if (documentRef.current?.updatedAt === document.updatedAt) {
            updateDocument(saved);
            setDirty(false);
          }
        })
        .catch(fail)
        .finally(() => setSaving(false));
    }, 450);
    return () => { if (saveTimer.current !== null) window.clearTimeout(saveTimer.current); };
  }, [document, dirty, updateDocument]);

  const hasRunningNodes = Boolean(document?.nodes.some((node) => node.runs.some((run) => run.status === 'running' || run.status === 'queued')));
  useEffect(() => {
    if (!hasRunningNodes) return;
    const timer = window.setInterval(() => {
      void window.starmix.getCreationCanvas(projectId).then((fresh) => {
        const current = documentRef.current;
        if (!current || current.id !== fresh.id) return;
        if (!dirty) {
          documentRef.current = fresh;
          setDocument(fresh);
          return;
        }
        const nodes = current.nodes.map((node) => {
          const serverNode = fresh.nodes.find((item) => item.id === node.id);
          if (!serverNode) return node;
          const runsChanged = serverNode.runs.length !== node.runs.length || serverNode.runs.some((run) => {
            const old = node.runs.find((item) => item.id === run.id);
            return !old || old.status !== run.status || old.progress !== run.progress || old.fileUrl !== run.fileUrl;
          });
          if (!runsChanged) return node;
          return {
            ...node,
            runs: serverNode.runs,
            selectedRunId: serverNode.selectedRunId ?? node.selectedRunId,
            previewUrl: serverNode.selectedRunId ? serverNode.previewUrl : node.previewUrl,
            data: serverNode.selectedRunId ? { ...nodeData(node), selectedRunId: serverNode.selectedRunId } : node.data,
            isStale: serverNode.isStale,
          };
        });
        const next = { ...current, nodes };
        documentRef.current = next;
        setDocument(next);
      }).catch(fail);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [dirty, hasRunningNodes, projectId]);

  const edgesFor = (source: CreationCanvasNode, targetId: string): CreationCanvasEdge[] => {
    if (!document) return [];
    return [...document.edges, { id: makeId('ce'), source: source.id, target: targetId, position: document.edges.length }];
  };

  const commit = (nodes: CreationCanvasNode[], edges = document?.edges ?? []): void => {
    if (!document) return;
    updateDocument({ ...document, nodes, edges, updatedAt: Date.now() }, true);
  };

  const addGenerator = (kind: 'image' | 'video'): void => {
    if (!document) return;
    const count = document.nodes.length;
    const node: CreationCanvasNode = {
      id: makeId('ccn'), kind, x: 180 + (count % 4) * 370, y: 170 + Math.floor(count / 4) * 650,
      data: { title: kind === 'image' ? '图片生成' : '视频生成', prompt: '', aspectRatio: '16:9', ...(kind === 'image' ? { imageSize: '1K' } : { durationSeconds: 5 }) },
      title: kind === 'image' ? '图片生成' : '视频生成', subtitle: kind === 'image' ? '16:9' : '5 秒', previewUrl: null,
      selectedRunId: null, isStale: false, runs: [],
    };
    commit([...document.nodes, node]);
  };

  const addAsset = (asset: CreationCanvasAssetOption): void => {
    if (!document) return;
    const count = document.nodes.length;
    const node: CreationCanvasNode = {
      id: makeId('ccn'), kind: 'asset_image', x: 80 + (count % 4) * 350, y: 120 + Math.floor(count / 4) * 350,
      data: { title: asset.name, imageId: asset.imageId, assetId: asset.assetId, assetType: asset.assetType, versionId: asset.versionId, versionLabel: asset.versionLabel, filePath: asset.filePath },
      title: asset.name, subtitle: `${asset.assetType} · ${asset.versionLabel}`, previewUrl: asset.imageUrl,
      selectedRunId: null, isStale: false, runs: [],
    };
    commit([...document.nodes, node]);
  };

  const addLocalImages = async (): Promise<void> => {
    if (!document) return;
    setError(null);
    try {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      const latest = documentRef.current;
      if (latest) {
        const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(latest));
        saveChain.current = task.then(() => undefined, () => undefined);
        await task;
        if (documentRef.current?.updatedAt === latest.updatedAt) setDirty(false);
      }
      updateDocument(await window.starmix.addCreationCanvasImages(projectId, document.id));
    }
    catch (cause) { fail(cause); }
  };

  const editNode = (nodeId: string, patch: Record<string, unknown>): void => {
    if (!document) return;
    const node = document.nodes.find((item) => item.id === nodeId);
    if (busyNodes.has(nodeId) || node?.runs.some((run) => run.status === 'running' || run.status === 'queued')) return;
    commit(document.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const data = { ...nodeData(node), ...patch };
      const title = typeof data.title === 'string' && data.title.trim()
        ? data.title.trim().slice(0, 120)
        : node.kind === 'image' ? '图片生成' : node.kind === 'video' ? '视频生成' : node.kind === 'asset_image' ? '图片素材' : '本地图片';
      return { ...node, title, data };
    }));
  };

  const startConnection = (node: CreationCanvasNode): void => {
    setConnecting(node.id);
  };

  const connectTo = (target: CreationCanvasNode): void => {
    if (!document || !connecting) return;
    const source = document.nodes.find((node) => node.id === connecting);
    setConnecting(null);
    if (!source) return;
    if (!compatible(source, target)) { setError('图片素材或图片生成节点只能连接到兼容的图片／视频生成节点'); return; }
    if (document.edges.some((edge) => edge.source === source.id && edge.target === target.id)) return;
    if (target.kind === 'video' && document.edges.some((edge) => edge.target === target.id)) {
      setError('视频节点只支持一个明确的图片首帧输入');
      return;
    }
    commit(document.nodes, edgesFor(source, target.id));
  };

  const runNode = async (node: CreationCanvasNode): Promise<void> => {
    if (!document || busyNodes.has(node.id)) return;
    const hasInput = document.edges.some((edge) => edge.target === node.id);
    const acknowledge = hasInput && window.confirm('当前服务的图片参考能力可能因模型而异。请确认你已核实当前服务支持这些输入图片，再继续生成。');
    if (hasInput && !acknowledge) return;
    setError(null);
    setBusyNodes((current) => new Set(current).add(node.id));
    try {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      const latest = documentRef.current;
      if (latest) {
        const task = saveChain.current.then(() => window.starmix.saveCreationCanvas(latest));
        saveChain.current = task.then(() => undefined, () => undefined);
        await task;
        if (documentRef.current?.updatedAt === latest.updatedAt) setDirty(false);
      }
      const updated = await window.starmix.runCreationCanvasNode(projectId, document.id, node.id, acknowledge);
      updateDocument(updated);
    } catch (cause) {
      fail(cause);
      try { updateDocument(await window.starmix.getCreationCanvas(projectId)); } catch { /* keep the original generation error visible */ }
    }
    finally { setBusyNodes((current) => { const next = new Set(current); next.delete(node.id); return next; }); }
  };

  const selectRun = (node: CreationCanvasNode, runId: string): void => editNode(node.id, { selectedRunId: runId });

  const cancelRun = async (node: CreationCanvasNode): Promise<void> => {
    const run = node.runs.find((item) => item.status === 'running' || item.status === 'queued');
    if (!run) return;
    try { await window.starmix.cancelCreationCanvasRun(run.jobId); }
    catch (cause) { fail(cause); }
  };

  const saveImage = async (node: CreationCanvasNode): Promise<void> => {
    if (!document || !node.selectedRunId) return;
    const versionId = textData(node, 'saveVersionId') || versions.find((item) => !item.isLocked)?.versionId;
    if (!versionId) { setError('项目里没有可保存图片的造型版本，请先创建或解锁一个造型'); return; }
    try {
      await window.starmix.saveCreationCanvasImage(projectId, document.id, node.id, node.selectedRunId, versionId);
      setNotice('图片已保存到资产造型');
      setAssets(await window.starmix.listCreationCanvasAssets(projectId));
    } catch (cause) { fail(cause); }
  };

  const saveVideo = async (node: CreationCanvasNode): Promise<void> => {
    if (!document || !node.selectedRunId) return;
    const segmentId = textData(node, 'saveSegmentId') || segments[0]?.id;
    if (!segmentId) { setError('项目里还没有分镜段，先到任一集的分镜页创建分镜'); return; }
    try {
      await window.starmix.saveCreationCanvasVideo(projectId, document.id, node.id, node.selectedRunId, segmentId);
      setNotice('视频已绑定到分镜段');
    } catch (cause) { fail(cause); }
  };

  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, node: CreationCanvasNode): void => {
    if (!document || !rootRef.current) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = node.x;
    const originY = node.y;
    const element = rootRef.current;
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const current = documentRef.current;
      if (!current) return;
      const nodes = current.nodes.map((item) => item.id === node.id ? { ...item, x: originX + dx, y: originY + dy } : item);
      const next = { ...current, nodes, updatedAt: Date.now() };
      documentRef.current = next;
      setDocument(next);
      setDirty(true);
    };
    const stop = (): void => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', stop);
      element.removeEventListener('pointercancel', stop);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', stop);
    element.addEventListener('pointercancel', stop);
  };

  const removeEdge = (id: string): void => {
    if (document) commit(document.nodes, document.edges.filter((edge) => edge.id !== id));
  };

  const removeNode = (node: CreationCanvasNode): void => {
    if (!document) return;
    if (node.runs.length) { setError('保留生成历史的节点不能删除；结果仍可回看或另建节点'); return; }
    commit(document.nodes.filter((item) => item.id !== node.id), document.edges.filter((edge) => edge.source !== node.id && edge.target !== node.id));
  };

  const edges = useMemo(() => document?.edges ?? [], [document]);
  const canvasNodes = document?.nodes ?? [];
  const imageProviders = providers.filter((provider) => provider.kind === 'image');
  const videoProviders = providers.filter((provider) => provider.kind === 'video');
  const surfaceWidth = Math.max(CANVAS_W, ...canvasNodes.map((node) => node.x + NODE_W + 240));
  const surfaceHeight = Math.max(CANVAS_H, ...canvasNodes.map((node) => node.y + 900 + node.runs.length * 46));

  if (loading) return <div className="creation-canvas__loading">正在打开创作画布…</div>;
  if (!document) return <div className="creation-canvas__loading"><div className="alert"><strong>画布读取失败</strong><span>{error ?? '请重试'}</span></div></div>;

  return (
    <section className="creation-canvas" aria-label="项目创作画布">
      <header className="creation-canvas__toolbar">
        <div>
          <div className="view__eyebrow">{projectName} · 项目级创作空间</div>
          <h1 className="creation-canvas__title">{document.name}</h1>
          <p className="creation-canvas__hint">图片与视频可以独立生成，也可以通过连线传递参考图。拖动画布节点整理工作区。</p>
        </div>
        <div className="creation-canvas__actions">
          <span className="creation-canvas__save">{saving ? '保存中…' : dirty ? '有未保存修改' : '已保存'}</span>
          <button type="button" className="btn" onClick={() => void addLocalImages()}>导入图片</button>
          <select className="creation-canvas__assetpick" aria-label="从资产库添加图片" defaultValue="" onChange={(event) => { const asset = assets.find((item) => item.id === event.target.value); if (asset) addAsset(asset); event.currentTarget.value = ''; }}>
            <option value="">从资产库添加</option>
            {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} · {asset.versionLabel}</option>)}
          </select>
          <button type="button" className="btn" onClick={() => addGenerator('image')}>＋ 图片生成</button>
          <button type="button" className="btn btn--primary" onClick={() => addGenerator('video')}>＋ 视频生成</button>
        </div>
      </header>

      {(error || notice) && <div className={error ? 'creation-canvas__message creation-canvas__message--error' : 'creation-canvas__message'} role="status">
        <span>{error ?? notice}</span><button type="button" onClick={() => { setError(null); setNotice(null); }}>知道了</button>
      </div>}

      <div className="creation-canvas__board" ref={rootRef}>
        <div className="creation-canvas__surface" style={{ width: surfaceWidth, height: surfaceHeight }}>
          <svg className="creation-canvas__edges" width={surfaceWidth} height={surfaceHeight} aria-label="画布连线">
            <defs><marker id="creation-canvas-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#988f81" /></marker></defs>
            {edges.map((edge) => {
              const d = edgePath(edge, document.nodes);
              return d ? <g key={edge.id} className="creation-canvas__edge"><path d={d} /><path d={d} className="creation-canvas__edge-hit" onClick={() => removeEdge(edge.id)} /><text x={((document.nodes.find((node) => node.id === edge.source)?.x ?? 0) + (document.nodes.find((node) => node.id === edge.target)?.x ?? 0) + NODE_W) / 2} y={((document.nodes.find((node) => node.id === edge.source)?.y ?? 0) + (document.nodes.find((node) => node.id === edge.target)?.y ?? 0)) / 2 + 70}>×</text></g> : null;
            })}
          </svg>
          {document.nodes.map((node) => {
            const data = nodeData(node);
            const runningRun = node.runs.find((run) => run.status === 'running' || run.status === 'queued');
            const currentProgress = runningRun ? progress[runningRun.jobId] : undefined;
            const selectedRun = node.runs.find((run) => run.id === node.selectedRunId);
            const isGenerator = node.kind === 'image' || node.kind === 'video';
            const previewUrl = isGenerator ? selectedRun?.fileUrl ?? null : node.previewUrl;
            const selectableVersions = versions.filter((version) => !version.isLocked);
            return <article key={node.id} className={`creation-node creation-node--${node.kind}${connecting === node.id ? ' creation-node--connecting' : ''}`} style={{ left: node.x, top: node.y, width: NODE_W }}>
              {(node.kind === 'asset_image' || node.kind === 'local_image' || node.kind === 'image') && <button type="button" className="creation-node__socket creation-node__socket--output" onClick={() => startConnection(node)} title="开始连接：点击目标生成节点左侧圆点" aria-label={`${node.title}输出端`} />}
              {isGenerator && <button type="button" className="creation-node__socket creation-node__socket--input" onClick={() => connecting ? connectTo(node) : setError('先点击一个图片素材或图片生成节点右侧圆点，再点击这里')} title="连接输入" aria-label={`${node.title}输入端`} />}
              <header className="creation-node__head">
                <span className="creation-node__kind">{node.kind === 'video' ? '视频生成' : node.kind === 'image' ? '图片生成' : node.kind === 'asset_image' ? '资产图片' : '本地图片'}</span>
                <button type="button" className="creation-node__drag" onPointerDown={(event) => beginDrag(event, node)} title="拖动节点" aria-label={`拖动${node.title}`}>⠿</button>
                <button type="button" className="creation-node__remove" onClick={() => removeNode(node)} title="删除节点" aria-label={`删除${node.title}`}>×</button>
              </header>
              <div className="creation-node__body">
                <input className="creation-node__title" aria-label="节点名称" maxLength={120} value={String(data.title ?? node.title)} onChange={(event) => editNode(node.id, { title: event.target.value })} />
                {previewUrl && <div className={`creation-node__preview${node.kind === 'video' ? ' creation-node__preview--video' : ''}`}>
                  {node.kind === 'video' ? <video src={previewUrl} controls preload="metadata" /> : <img src={previewUrl} alt={node.title} />}
                  {node.isStale && <span className="creation-node__stale">上游版本已更新</span>}
                </div>}
                {isGenerator && <>
                  <label className="creation-node__field"><span>提示词</span><textarea rows={4} maxLength={8000} value={String(data.prompt ?? '')} onChange={(event) => editNode(node.id, { prompt: event.target.value })} placeholder={node.kind === 'image' ? '描述想生成的画面…' : '描述镜头运动、主体动作与氛围…'} /></label>
                  <div className="creation-node__row">
                    <label><span>比例</span><select value={String(data.aspectRatio ?? '16:9')} onChange={(event) => editNode(node.id, { aspectRatio: event.target.value })}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>
                    {node.kind === 'image' ? <label><span>尺寸</span><select value={String(data.imageSize ?? '1K')} onChange={(event) => editNode(node.id, { imageSize: event.target.value })}><option>1K</option><option>2K</option><option>4K</option></select></label> : <label><span>时长</span><select value={String(data.durationSeconds ?? 5)} onChange={(event) => editNode(node.id, { durationSeconds: Number(event.target.value) })}>{[5, 8, 10, 15, 20, 30].map((seconds) => <option key={seconds} value={seconds}>{seconds} 秒</option>)}</select></label>}
                  </div>
                  {node.kind === 'video' && <label className="creation-node__field"><span>分辨率</span><select value={String(data.resolution ?? '')} onChange={(event) => editNode(node.id, { resolution: event.target.value || null })}><option value="">服务默认</option><option>480p</option><option>720p</option><option>1080p</option></select></label>}
                  <label className="creation-node__field"><span>生成服务</span><select value={String(data.providerId ?? '')} onChange={(event) => editNode(node.id, { providerId: event.target.value || null })}><option value="">默认服务</option>{(node.kind === 'image' ? imageProviders : videoProviders).map((provider) => <option key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>)}</select></label>
                </>}
                {!isGenerator && <div className="creation-node__assetmeta">{node.subtitle}<button type="button" onClick={onOpenAssets}>打开资产库</button></div>}

                {isGenerator && <div className="creation-node__connect">
                  <span>{document.edges.filter((edge) => edge.target === node.id).length ? `输入 ${document.edges.filter((edge) => edge.target === node.id).length}` : '参考图输入'}</span>
                  {connecting === node.id && <button type="button" className="btn btn--small" onClick={() => setConnecting(null)}>取消连线</button>}
                </div>}

                {isGenerator && <div className="creation-node__runbar">
                  <button type="button" className="btn btn--primary btn--small" onClick={() => void runNode(node)} disabled={busyNodes.has(node.id) || Boolean(runningRun)}>{busyNodes.has(node.id) || runningRun ? '生成中…' : '运行此节点'}</button>
                  {runningRun && <button type="button" className="btn btn--small" onClick={() => void cancelRun(node)}>取消</button>}
                </div>}
                {runningRun && <div className="creation-node__progress"><div><span>{currentProgress?.note ?? '任务已提交'}</span><span>{currentProgress?.progress ?? runningRun.progress}%</span></div><progress max={100} value={currentProgress?.progress ?? runningRun.progress} /></div>}

                {isGenerator && node.runs.length > 0 && <section className="creation-node__history"><div className="creation-node__sectiontitle">结果历史 · {node.runs.length}</div>
                  {node.runs.map((run) => <button key={run.id} type="button" className={`creation-node__run${run.id === node.selectedRunId ? ' creation-node__run--selected' : ''}`} onClick={() => selectRun(node, run.id)} disabled={run.status !== 'succeeded'}>
                    <span className="creation-node__thumb">{run.fileUrl && (node.kind === 'video' ? <video src={run.fileUrl} /> : <img src={run.fileUrl} alt="" />)}</span>
                    <span className="creation-node__runtext"><strong>{statusLabel(run.status)} · {new Date(run.createdAt).toLocaleString()}</strong><small>{run.provider}{run.missing ? ' · 文件缺失' : run.error ? ` · ${run.error}` : ''}</small></span>
                    <span className="creation-node__radio">{run.id === node.selectedRunId ? '●' : '○'}</span>
                  </button>)}
                </section>}
                {isGenerator && selectedRun?.status === 'succeeded' && <div className="creation-node__savebox">
                  {node.kind === 'image' ? <><select value={String(data.saveVersionId ?? '')} onChange={(event) => editNode(node.id, { saveVersionId: event.target.value })}><option value="">保存到资产造型…</option>{selectableVersions.map((version) => <option key={version.versionId} value={version.versionId}>{version.assetName} · {version.versionLabel}</option>)}</select><button type="button" className="btn btn--small" onClick={() => void saveImage(node)}>保存为资产图</button></> : <><select value={String(data.saveSegmentId ?? '')} onChange={(event) => editNode(node.id, { saveSegmentId: event.target.value })}><option value="">选择分镜段…</option>{segments.map((segment) => <option key={segment.id} value={segment.id}>第 {segment.episodeSeq} 集 · 段 {segment.seq} · {segment.title}</option>)}</select><button type="button" className="btn btn--small" onClick={() => void saveVideo(node)}>绑定到分镜</button></>}
                </div>}
              </div>
            </article>;
          })}
          {document.nodes.length === 0 && <div className="creation-canvas__empty">从上方添加图片、资产素材或生成节点，开始搭建画布。</div>}
        </div>
      </div>
    </section>
  );
}
