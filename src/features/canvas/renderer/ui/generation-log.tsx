import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { starmixCanvasApi } from '../host/access';
import { GENERATION_LOG_EVENT, type GenerationLogOpenDetail } from '../host/generation-log';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 节点上点「日志」后打开的只读浮窗；生成中每 2.5 秒刷新一次，不挡画布操作。 */
export default function GenerationLog(): JSX.Element | null {
  const [requestId, setRequestId] = useState('');
  const [text, setText] = useState('');
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onOpen = (event: Event): void => {
      const detail = (event as CustomEvent<GenerationLogOpenDetail>).detail;
      if (typeof detail?.requestId === 'string' && detail.requestId) {
        setRequestId(detail.requestId);
        setText('');
        setError('');
        setUpdatedAt(null);
      }
    };
    window.addEventListener(GENERATION_LOG_EVENT, onOpen);
    return () => window.removeEventListener(GENERATION_LOG_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!requestId) return;
    const api = starmixCanvasApi();
    if (!api) {
      setError('当前窗口没有宿主接口，读不到主进程日志');
      return;
    }

    let alive = true;
    const read = (): void => {
      setLoading(true);
      void api.readGenerationLog(requestId).then((log) => {
        if (!alive) return;
        setText(log.text);
        setUpdatedAt(log.updatedAt);
        setError('');
      }).catch((cause: unknown) => {
        if (alive) setError(errorText(cause));
      }).finally(() => {
        if (alive) setLoading(false);
      });
    };

    read();
    const timer = window.setInterval(read, 2500);
    window.setTimeout(() => closeRef.current?.focus(), 0);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [requestId, tick]);

  useEffect(() => {
    if (!requestId) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setRequestId('');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestId]);

  if (!requestId) return null;

  const stamp = updatedAt
    ? new Date(updatedAt).toLocaleTimeString('zh-CN', { hour12: false })
    : '未写入';

  return (
    <div
      role="dialog"
      aria-label="生成日志"
      className="fixed bottom-4 right-4 z-[60] flex max-h-[45vh] w-[440px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface text-canvas-text shadow-2xl"
      onWheel={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-canvas-border px-3 py-2">
        <div className="min-w-0">
          <strong className="text-xs">生成日志</strong>
          <span className="ml-2 truncate font-mono text-[10px] text-canvas-text-muted" title={requestId}>{requestId}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-[10px] text-canvas-text-muted">{stamp}</span>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--secondary" disabled={loading} onClick={() => setTick((current) => current + 1)}>
            刷新
          </button>
          <button ref={closeRef} type="button" className="ui-btn ui-btn--sm ui-btn--secondary" aria-label="关闭生成日志" onClick={() => setRequestId('')}>
            关闭
          </button>
        </div>
      </div>
      <pre className="ui-scroll min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[11px] leading-relaxed text-canvas-text-secondary">
        {error || text || (loading ? '正在读取日志…' : '还没有写入日志')}
      </pre>
    </div>
  );
}
