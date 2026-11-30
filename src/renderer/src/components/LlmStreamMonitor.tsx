import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { LlmStreamEvent, LlmStreamSession, LlmStreamStatus, LlmStreamView } from '../../../platform/contract';
import { messageOf } from '../lib/errors';

const STATUS_LABEL: Record<LlmStreamStatus, string> = {
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

/** 保留的显示长度；和主进程一致，只留尾部，避免超长 JSON 撑爆界面。 */
const MAX_TEXT = 200_000;

function appendText(current: string, append: string): string {
  const next = current + append;
  return next.length > MAX_TEXT ? next.slice(-MAX_TEXT) : next;
}

function rankOf(session: LlmStreamSession): number {
  return session.status === 'running' ? 0 : 1;
}

/**
 * 顶栏的模型输出监控。
 *
 * 按钮常驻；有流式请求时亮起。展开后按任务分标签，选中哪一条就看哪一条的实时正文。
 * 请求可能在任意页面发起，所以这里只听主进程广播，不依赖当前页面的状态。
 */
export function LlmStreamMonitor(): JSX.Element {
  const [open, setOpen] = useState(false);
  const [morph, setMorph] = useState<'in' | 'open' | 'out'>('in');
  const [origin, setOrigin] = useState({ w: 110, h: 34 });
  const [sessions, setSessions] = useState<Record<string, LlmStreamView>>({});
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** null = 自动：还没正文就先看思考，避免思考期界面一片空白 */
  const [channelOverride, setChannelOverride] = useState<'content' | 'reasoning' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);
  const stickToBottom = useRef(true);

  /** 胶囊形变：从触发按钮的尺寸与圆角展开为面板（规范 §8）。 */
  const openPanel = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect();
    setOrigin({ w: rect?.width ?? 110, h: rect?.height ?? 34 });
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setOpen(true);
    setMorph('in');
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setMorph('open'));
    });
  };

  const closePanel = useCallback((): void => {
    setMorph('out');
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      triggerRef.current?.focus();
    }, 360);
  }, []);

  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);

  useEffect(() => {
    let alive = true;
    let loaded = false;
    const pending: LlmStreamEvent[] = [];

    const apply = (event: LlmStreamEvent): void => {
      setSessions((prev) => {
        const current = prev[event.session.id];
        // 列表快照与增量可能重叠：只接收当前字数之后的那一段。两个通道各自计数，不能混算。
        const piece = Array.from(event.append);
        const isReasoning = event.channel === 'reasoning';
        const known = isReasoning ? (current?.reasoningChars ?? 0) : (current?.chars ?? 0);
        const skip = Math.max(0, Math.min(known - event.fromChars, piece.length));
        const append = piece.slice(skip).join('');
        return {
          ...prev,
          [event.session.id]: {
            ...event.session,
            text: isReasoning ? (current?.text ?? '') : appendText(current?.text ?? '', append),
            reasoning: isReasoning ? appendText(current?.reasoning ?? '', append) : (current?.reasoning ?? ''),
            preview: current?.preview ?? '',
          },
        };
      });
      if (event.type === 'start') setSelectedId((prev) => prev || event.session.id);
    };

    const off = window.starmix.onLlmStreamEvent((event) => {
      if (!alive) return;
      if (!loaded) {
        pending.push(event);
        return;
      }
      apply(event);
    });

    void window.starmix
      .listLlmStreams()
      .then((list) => {
        if (!alive) return;
        setSessions(Object.fromEntries(list.map((item) => [item.id, item])));
        const first = list.find((item) => item.status === 'running') ?? list[0];
        if (first) setSelectedId((prev) => (prev && list.some((item) => item.id === prev) ? prev : first.id));
        loaded = true;
        for (const event of pending.splice(0)) apply(event);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setError(messageOf(cause));
        loaded = true;
        for (const event of pending.splice(0)) apply(event);
      });

    return () => {
      alive = false;
      off();
    };
  }, []);

  const list = useMemo(
    () =>
      Object.values(sessions).sort(
        (a, b) => rankOf(a) - rankOf(b) || b.startedAt - a.startedAt,
      ),
    [sessions],
  );
  const running = list.filter((item) => item.status === 'running').length;
  const visible = list.filter((item) => item.status === 'running' || item.id === selectedId);
  const selected = sessions[selectedId] ?? list[0] ?? null;
  const showReasoning =
    channelOverride === 'reasoning' ||
    (channelOverride === null && (selected?.chars ?? 0) === 0 && (selected?.reasoningChars ?? 0) > 0);
  const shownText = selected ? (showReasoning ? selected.reasoning : selected.text) : '';

  useEffect(() => {
    if (selectedId && sessions[selectedId]) return;
    if (list[0]) setSelectedId(list[0].id);
    else setSelectedId('');
  }, [list, selectedId, sessions]);

  // 结束的任务留一会儿给人看最后几行；没被选中的 30 秒后从列表收起。
  useEffect(() => {
    const timers = Object.values(sessions)
      .filter((item) => item.status !== 'running' && item.id !== selectedId)
      .map((item) =>
        window.setTimeout(() => {
          setSessions((prev) => {
            if (!prev[item.id] || prev[item.id].status === 'running') return prev;
            const next = { ...prev };
            delete next[item.id];
            return next;
          });
        }, 30_000),
      );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [sessions, selectedId]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) closePanel();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closePanel();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, closePanel]);

  useEffect(() => {
    const element = outputRef.current;
    if (!open || !element || !stickToBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [open, shownText]);

  return (
    <div className="llmmon" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`btn btn--ghost llmmon__trigger${running > 0 ? ' llmmon__trigger--live' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="监控进行中的模型流式输出"
        onClick={() => (open ? closePanel() : openPanel())}
      >
        <span className={`llmmon__dot${running > 0 ? ' llmmon__dot--live' : ''}`} aria-hidden="true" />
        LLM 输出
        {running > 0 && <span className="llmmon__count">{running}</span>}
      </button>

      {open && (
        <div
          className={`llmmon__pop llmmon__pop--${morph}`}
          role="dialog"
          aria-label="LLM 实时输出"
          style={{
            clipPath:
              morph === 'open'
                ? 'inset(0 0 0 0 round 20px)'
                : `inset(0 0 calc(100% - ${origin.h}px) calc(100% - ${origin.w}px) round 999px)`,
            transitionDuration: morph === 'out' ? 'var(--dur-morph-out)' : 'var(--dur-morph)',
          }}
        >
          <div className="llmmon__morph">
          <div className="llmmon__head">
            <div>
              <strong>LLM 实时输出</strong>
              <span>{running > 0 ? `${running} 个任务生成中` : '暂无进行中的流式任务'}</span>
            </div>
            <button type="button" className="llmmon__close" aria-label="关闭" onClick={closePanel}>
              ×
            </button>
          </div>

          {visible.length > 0 && (
            <div className="llmmon__tabs" role="tablist" aria-label="流式任务">
              {visible.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={item.id === selected?.id}
                  className={`llmmon__tab${item.id === selected?.id ? ' llmmon__tab--active' : ''}`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setChannelOverride(null);
                    stickToBottom.current = true;
                  }}
                >
                  <span className="llmmon__tab-label">{item.label}</span>
                  <span className="llmmon__tab-meta">{item.detail ?? item.providerName}</span>
                  <span className={`llmmon__status llmmon__status--${item.status}`}>
                    {STATUS_LABEL[item.status]}
                    {item.reasoningChars > 0 ? ` · 思考 ${item.reasoningChars} 字` : ''} · 正文 {item.chars} 字
                  </span>
                </button>
              ))}
            </div>
          )}

          {selected ? (
            <>
              <div className="llmmon__caption">
                <span>{selected.label}</span>
                <span>{selected.providerName}</span>
                <span>{STATUS_LABEL[selected.status]}</span>
                {selected.reasoningChars > 0 && (
                  <span className="llmmon__channels">
                    <button
                      type="button"
                      className={`llmmon__channel${showReasoning ? ' llmmon__channel--active' : ''}`}
                      aria-pressed={showReasoning}
                      onClick={() => { setChannelOverride('reasoning'); stickToBottom.current = true; }}
                    >
                      思考 {selected.reasoningChars}
                    </button>
                    <button
                      type="button"
                      className={`llmmon__channel${!showReasoning ? ' llmmon__channel--active' : ''}`}
                      aria-pressed={!showReasoning}
                      onClick={() => { setChannelOverride('content'); stickToBottom.current = true; }}
                    >
                      正文 {selected.chars}
                    </button>
                  </span>
                )}
              </div>
              <pre
                className="llmmon__output"
                ref={outputRef}
                onScroll={(event) => {
                  const element = event.currentTarget;
                  stickToBottom.current =
                    element.scrollHeight - element.scrollTop - element.clientHeight < 24;
                }}
              >
                {shownText ||
                  (selected.status === 'running'
                    ? selected.reasoningChars > 0
                      ? '模型正在思考，正文还没开始…'
                      : '等待模型返回…'
                    : '没有收到正文')}
              </pre>
              {selected.error && <div className="llmmon__error">{selected.error}</div>}
            </>
          ) : (
            <div className="llmmon__empty">下一次模型流式输出会显示在这里。</div>
          )}

          {error && <div className="llmmon__error">{error}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
