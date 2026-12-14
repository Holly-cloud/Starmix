import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  canvasDetailOf,
  canvasTitleOf,
  loadCanvasEntries,
  type StarmixCanvasEntry,
} from '../canvas/canvas-catalog';

/**
 * 画布首页：只看两类画布。
 *
 * 「画布」是独立文档，可随意新建/删除；「分镜画布」由分镜页「送入画布」生成，
 * 绑定集+套。首页以画布文档列表为全集，删除后卡片直接消失。
 */

interface CanvasHomeProps {
  /** 打开某份已有画布 */
  onOpen: (entry: StarmixCanvasEntry) => void;
  /** 删除画布文档；只删画布，不动 Starmix 的项目与分镜 */
  onDelete: (entry: StarmixCanvasEntry) => Promise<void>;
  /** 新建一份不绑定项目的普通画布 */
  onCreate: () => Promise<void>;
}

function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (!Number.isFinite(diff) || diff < 0) return '';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(timestamp).toLocaleDateString();
}

function entryTitle(entry: StarmixCanvasEntry): string {
  if (entry.kind !== 'storyboard') return entry.summary.name;
  return entry.target ? canvasTitleOf(entry.target) : entry.binding?.name ?? entry.summary.name;
}

function entryDetail(entry: StarmixCanvasEntry): string {
  if (entry.kind !== 'storyboard') return '';
  return entry.target ? canvasDetailOf(entry.target) : '';
}

export default function CanvasHome({ onOpen, onDelete, onCreate }: CanvasHomeProps) {
  const [entries, setEntries] = useState<StarmixCanvasEntry[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StarmixCanvasEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const load = useCallback(() => {
    setError('');
    loadCanvasEntries().then(
      (list) => setEntries(list),
      (reason: unknown) => {
        setEntries([]);
        setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => {
    const sorted = [...(entries ?? [])].sort((left, right) => right.summary.updatedAt - left.summary.updatedAt);
    return {
      canvases: sorted.filter((entry) => entry.kind === 'canvas'),
      storyboards: sorted.filter((entry) => entry.kind === 'storyboard'),
    };
  }, [entries]);

  if (error) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas-bg px-6 text-canvas-text">
        <div className="max-w-md text-center">
          <p className="text-sm">画布首页读取失败：{error}</p>
          <button type="button" className="ui-btn ui-btn--secondary mt-4" onClick={load}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!entries) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-canvas-bg text-canvas-text">
        <p className="text-sm">正在读取画布…</p>
      </div>
    );
  }

  const create = async (): Promise<void> => {
    if (creating) return;
    setCreating(true);
    setCreateError('');
    try {
      await onCreate();
    } catch (reason) {
      setCreateError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setCreating(false);
    }
  };

  const createButton = (inEmpty: boolean) => (
    <button
      type="button"
      data-starmix-canvas-create
      disabled={creating}
      onClick={() => void create()}
      className={inEmpty ? 'ui-btn ui-btn--primary mt-3' : 'ui-btn ui-btn--primary ui-btn--sm'}
    >
      {creating ? '新建中…' : '新建画布'}
    </button>
  );

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await onDelete(deleteTarget);
      setDeleteTarget(null);
      load();
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDeleting(false);
    }
  };

  const renderCard = (entry: StarmixCanvasEntry) => {
    const title = entryTitle(entry);
    const detail = entryDetail(entry);
    const meta = relativeTime(entry.summary.updatedAt) || '已有画布';
    return (
      <div
        key={entry.canvasId}
        role="button"
        tabIndex={0}
        data-starmix-canvas-entry
        data-canvas-entry-kind={entry.kind}
        onClick={() => onOpen(entry)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onOpen(entry);
        }}
        className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface text-left transition-colors hover:border-brand focus-visible:border-brand focus-visible:outline-none"
      >
        <div className="flex aspect-[16/9] w-full items-center justify-center overflow-hidden bg-canvas-bg">
          {entry.summary.snapshot ? (
            <img src={entry.summary.snapshot} alt="" className="h-full w-full object-cover" draggable={false} />
          ) : (
            <span className="text-xs text-canvas-text-muted">还没有画布内容</span>
          )}
        </div>
        <div className="flex min-h-0 flex-col gap-0.5 px-3 py-2">
          <span className="truncate text-sm font-medium text-canvas-text">{title}</span>
          <span className="truncate text-xs text-canvas-text-muted">
            {[detail, meta].filter(Boolean).join(' · ')}
          </span>
        </div>
        <button
          type="button"
          aria-label={`删除画布：${title}`}
          title="删除画布"
          onClick={(event) => {
            event.stopPropagation();
            setDeleteError('');
            setDeleteTarget(entry);
          }}
          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md border border-canvas-border bg-canvas-surface/90 text-canvas-text-muted opacity-0 transition-opacity hover:text-red-400 focus-visible:opacity-100 group-hover:opacity-100"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
        </button>
      </div>
    );
  };

  return (
    <div className="ui-scroll h-screen w-screen overflow-y-auto bg-canvas-bg text-canvas-text">
      <div className="mx-auto max-w-6xl px-6 py-8">
        <header className="mb-6">
          <h1 className="text-lg font-semibold">创作画布</h1>
          <p className="mt-1 text-xs text-canvas-text-muted">画布可随意新建；分镜画布由分镜页「送入画布」生成。</p>
        </header>

        <section className="mb-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-canvas-text-secondary">画布</h2>
            {groups.canvases.length > 0 && createButton(false)}
          </div>
          {groups.canvases.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{groups.canvases.map(renderCard)}</div>
          ) : (
            <div className="rounded-xl border border-dashed border-canvas-border px-4 py-6 text-center">
              <p className="text-sm text-canvas-text-muted">还没有画布。点「新建画布」开始。</p>
              {createButton(true)}
            </div>
          )}
          {createError && <p className="mt-2 text-xs text-red-400">{createError}</p>}
        </section>

        <section>
          <h2 className="mb-3 text-sm font-medium text-canvas-text-secondary">分镜画布</h2>
          {groups.storyboards.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{groups.storyboards.map(renderCard)}</div>
          ) : (
            <p className="rounded-xl border border-dashed border-canvas-border px-4 py-6 text-center text-sm text-canvas-text-muted">
              还没有分镜画布。到分镜页点「送入画布」新建。
            </p>
          )}
        </section>
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div role="dialog" aria-modal="true" aria-label="删除画布" className="w-full max-w-sm rounded-xl border border-canvas-border bg-canvas-surface p-5">
            <h2 className="text-sm font-semibold text-canvas-text">删除画布</h2>
            <p className="mt-2 text-sm text-canvas-text-secondary">
              {deleteTarget.kind === 'storyboard'
                ? `将删除「${entryTitle(deleteTarget)}」的画布内容。织星里的分镜不会被删除。`
                : `将删除「${entryTitle(deleteTarget)}」的画布内容，删除后不可恢复。`}
            </p>
            {deleteError && <p className="mt-2 text-xs text-red-400">{deleteError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="ui-btn ui-btn--secondary"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="ui-btn ui-btn--danger"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                {deleting ? '删除中…' : '删除画布'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
