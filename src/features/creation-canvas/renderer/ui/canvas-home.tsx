import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadCanvasEntries, type StarmixCanvasEntry } from '../canvas/canvas-catalog';

/**
 * 画布首页：一眼看全所有落点。
 *
 * 分两组：全局画布（每个 Starmix 项目一份）与集绑定画布（每集的每套分镜一份）。
 * 已建过画布的显示缩略图与最近改动；还没建的显示占位，点进去会新建。
 */

interface CanvasHomeProps {
  /** 打开某份画布；由宿主入口负责带上正确的项目与集参数 */
  onOpen: (entry: StarmixCanvasEntry) => void;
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

function subtitleOf(entry: StarmixCanvasEntry): string {
  const { target } = entry;
  if (target.kind === 'project') return target.projectName;
  const parts = [`第 ${target.episodeSeq ?? '?'} 集`, target.episodeTitle, target.durationTarget ? `${target.durationTarget} 秒版` : null];
  const head = parts.filter(Boolean).join(' · ');
  return target.setLabel ? `${head} · ${target.setLabel}` : head;
}

export default function CanvasHome({ onOpen }: CanvasHomeProps) {
  const [entries, setEntries] = useState<StarmixCanvasEntry[] | null>(null);
  const [error, setError] = useState('');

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
    const list = entries ?? [];
    return {
      global: list.filter((entry) => entry.target.kind === 'project'),
      episodes: list.filter((entry) => entry.target.kind === 'episode'),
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

  const renderCard = (entry: StarmixCanvasEntry) => (
    <button
      key={entry.key}
      type="button"
      data-starmix-canvas-entry
      data-canvas-entry-kind={entry.target.kind}
      onClick={() => onOpen(entry)}
      className="group flex flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface text-left transition-colors hover:border-brand"
    >
      <div className="flex aspect-[16/9] w-full items-center justify-center overflow-hidden bg-canvas-bg">
        {entry.canvas?.snapshot ? (
          <img src={entry.canvas.snapshot} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <span className="text-xs text-canvas-text-muted">还没有画布内容</span>
        )}
      </div>
      <div className="flex min-h-0 flex-col gap-1 px-3 py-2">
        <span className="truncate text-sm font-medium text-canvas-text">{subtitleOf(entry)}</span>
        <span className="truncate text-xs text-canvas-text-muted">
          {entry.canvas ? relativeTime(entry.canvas.updatedAt) || '已有画布' : '尚未创建'}
        </span>
      </div>
    </button>
  );

  const empty = (text: string) => (
    <p className="rounded-xl border border-dashed border-canvas-border px-4 py-6 text-center text-sm text-canvas-text-muted">
      {text}
    </p>
  );

  return (
    <div className="ui-scroll h-screen w-screen overflow-y-auto bg-canvas-bg text-canvas-text">
      <div className="mx-auto max-w-6xl px-6 py-8">
        <header className="mb-6">
          <h1 className="text-lg font-semibold">创作画布</h1>
        </header>

        <section className="mb-8">
          <h2 className="mb-3 text-sm font-medium text-canvas-text-secondary">全局画布</h2>
          {groups.global.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{groups.global.map(renderCard)}</div>
          ) : (
            empty('还没有项目画布。到主窗口新建项目后再来。')
          )}
        </section>

        <section>
          <h2 className="mb-3 text-sm font-medium text-canvas-text-secondary">集绑定画布</h2>
          {groups.episodes.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{groups.episodes.map(renderCard)}</div>
          ) : (
            empty('还没有集绑定画布。在分镜页点「送入画布」后会出现在这里。')
          )}
        </section>
      </div>    </div>
  );
}
