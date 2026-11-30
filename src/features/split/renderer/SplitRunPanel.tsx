// 拆镜运行面板：把整条流水线实时摊开。
//
// 以前分析一完成对话框就转后台，只剩任务页一个总进度条；模型思考期更是完全看不见，
// 界面停在「等待模型返回…」好几分钟。这里按段展示状态、耗时、思考量与实时输出。
// 运行态走轻量接口轮询，不拉快照全文；实时正文与思考走已有的流式广播。

import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  LlmStreamEvent,
  LlmStreamView,
  SplitBlock,
  SplitJobRun,
  SplitRunStage,
  SplitSegmentRun,
} from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

const RUN_STATUS_LABEL: Record<SplitSegmentRun['status'], string> = {
  queued: '排队中',
  running: '生成中',
  done: '已完成',
  failed: '失败',
};

const MAX_TEXT = 200_000;

function appendText(current: string, append: string): string {
  const next = current + append;
  return next.length > MAX_TEXT ? next.slice(-MAX_TEXT) : next;
}

function clockOf(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function runElapsed(run: SplitSegmentRun | null, now: number): string {
  if (!run?.startedAt) return '—';
  return clockOf((run.finishedAt ?? now) - run.startedAt);
}

export function SplitRunPanel({
  jobId,
  blocks,
  snapshotId,
  episodeSeq,
  planningSeconds,
  onCancel,
  onReview,
  onActiveChange,
}: {
  jobId: string;
  blocks: SplitBlock[];
  snapshotId: string | null;
  episodeSeq: number;
  planningSeconds: number | null;
  onCancel: () => void;
  onReview: () => void;
  /** 运行中才点亮光晕；结束/失败后交给状态色表达 */
  onActiveChange?: (active: boolean) => void;
}): JSX.Element {
  const [run, setRun] = useState<SplitJobRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<number | null>(null);
  const [streams, setStreams] = useState<Record<string, LlmStreamView>>({});
  const [channelOverride, setChannelOverride] = useState<'content' | 'reasoning' | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    let alive = true;
    const load = async (): Promise<void> => {
      try {
        const next = await window.starmix.getSplitJobRun(jobId);
        if (!alive) return;
        setRun(next);
        setError(null);
      } catch (cause) {
        if (alive) setError(messageOf(cause));
      }
    };
    void load();
    const timer = window.setInterval(() => {
      setNow(Date.now());
      void load();
    }, 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [jobId]);

  useEffect(() => {
    let alive = true;
    let loaded = false;
    const pending: LlmStreamEvent[] = [];

    const apply = (event: LlmStreamEvent): void => {
      setStreams((prev) => {
        const current = prev[event.session.id];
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
        setStreams(Object.fromEntries(list.map((item) => [item.id, item])));
        loaded = true;
        for (const event of pending.splice(0)) apply(event);
      })
      .catch(() => {
        if (!alive) return;
        loaded = true;
        for (const event of pending.splice(0)) apply(event);
      });

    return () => {
      alive = false;
      off();
    };
  }, []);

  const rows = useMemo(() => {
    // 规划期 blocks 还是空的；运行留痕自带 preview，进入生成后格子靠它出现
    if (run && run.runs.length > 0) {
      return run.runs.map((item) => ({ index: item.seq, preview: item.preview || '', run: item }));
    }
    const bySeq = new Map((run?.runs ?? []).map((item) => [item.seq, item]));
    return blocks.map((block) => ({ index: block.index, preview: block.preview, run: bySeq.get(block.index) ?? null }));
  }, [blocks, run?.runs]);

  const active = run?.status === 'running' || run?.status === 'queued';
  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);
  const finished = run ? run.runs.filter((item) => item.status === 'done' || item.status === 'failed').length : 0;
  const flying = run?.runs.filter((item) => item.status === 'running').length ?? 0;
  const failed = run?.runs.filter((item) => item.status === 'failed').length ?? 0;
  const bad = run?.runs.filter((item) => item.status === 'done' && item.problem).length ?? 0;
  const reasoningTotal = run?.runs.reduce((sum, item) => sum + item.reasoningChars, 0) ?? 0;
  const contentTotal = run?.runs.reduce((sum, item) => sum + item.contentChars, 0) ?? 0;
  const totalMs = run ? (run.finishedAt ?? now) - run.startedAt : 0;

  const selectedRow = rows.find((row) => row.index === selected) ?? null;
  const selectedStream = useMemo(() => {
    // 规划阶段任务里还没有快照 id，规划结束后由运行态轮询补上
    const liveSnapshot = run?.snapshotId ?? snapshotId;
    if (!selectedRow || !liveSnapshot) return null;
    const key = `split:${liveSnapshot}:${selectedRow.index}`;
    return Object.values(streams).find((item) => item.key === key) ?? null;
  }, [selectedRow, snapshotId, run?.snapshotId, streams]);

  const showReasoning =
    channelOverride === 'reasoning' ||
    (channelOverride === null && (selectedStream?.chars ?? 0) === 0 && (selectedStream?.reasoningChars ?? 0) > 0);
  const shownText = selectedStream ? (showReasoning ? selectedStream.reasoning : selectedStream.text) : '';

  useEffect(() => {
    const element = outputRef.current;
    if (!element || !stickToBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [shownText, selected]);

  const stageOf = (stage: 'planning' | 'generating' | 'checking'): 'done' | 'running' | 'pending' => {
    if (!run) return stage === 'planning' ? 'running' : 'pending';
    const order: SplitRunStage[] = ['planning', 'generating', 'checking', 'done'];
    const current = order.indexOf(run.stage);
    const mine = order.indexOf(stage);
    if (mine < current) return 'done';
    if (mine === current) return run.stage === 'done' ? 'done' : 'running';
    return 'pending';
  };
  const planning = run?.stage === 'planning' ? run.planning : null;
  const planningMeta = planning
    ? `${clockOf(now - planning.startedAt)}${planning.receivedChars > 0 ? ` · 已收 ${planning.receivedChars} 字` : ''}`
    : planningSeconds === null
      ? null
      : clockOf(planningSeconds * 1000);

  return (
    <div className="splitrun">
      <ol className="splitrun__stages" aria-label="拆镜阶段">
        {([
          ['planning', '剧情规划', planningMeta],
          ['generating', run && run.stage !== 'planning' ? `逐段生成 ${finished}/${run.total}` : '逐段生成', run && run.stage !== 'planning' ? `并发 ${run.concurrency}` : null],
          ['checking', '资产名判定 · 写入', null],
        ] as const).map(([key, label, meta]) => {
          const state = stageOf(key);
          return (
            <li key={key} className={`splitrun__stage splitrun__stage--${state}`}>
              <span className="splitrun__stage-dot" aria-hidden="true" />
              <span className="splitrun__stage-label">{label}</span>
              {meta && <span className="splitrun__stage-meta">{meta}</span>}
            </li>
          );
        })}
      </ol>

      <div className="splitrun__stats">
        <span>第 {episodeSeq} 集</span>
        <span>总耗时 {clockOf(totalMs)}</span>
        <span>在飞 {flying}</span>
        {failed > 0 && <span className="splitrun__stat--bad">失败 {failed}</span>}
        {bad > 0 && <span className="splitrun__stat--warn">不合格 {bad}</span>}
        <span>思考 {reasoningTotal} 字</span>
        <span>正文 {contentTotal} 字</span>
      </div>

      {active && (
        <div className="splitrun__bar" role="progressbar" aria-valuenow={run?.progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.max(2, run?.progress ?? 0)}%` }} />
        </div>
      )}

      {error && <div className="notice notice--error">{error}</div>}

      {planning && (
        <div className="splitrun__planning" role="status">
          <strong>
            {planning.stage === 'checking'
              ? '正在核对原文与剧情规划'
              : planning.stage === 'receiving'
                ? '模型已响应，正在接收剧情规划'
                : '正在连接模型，等待响应'}
          </strong>
          <span>规划完成后自动开始逐段生成；关掉窗口不会中断。</span>
        </div>
      )}

      <div className="splitrun__grid">
        {rows.length === 0 && !planning && <div className="placeholder">这次任务没有记录分段</div>}
        {rows.map(({ index, preview, run: item }) => {
          const status = item?.status ?? 'queued';
          const isSelected = selected === index;
          return (
            <button
              type="button"
              key={index}
              className={`splitrun__cell splitrun__cell--${status}${item?.problem ? ' splitrun__cell--bad' : ''}${isSelected ? ' splitrun__cell--selected' : ''}`}
              aria-pressed={isSelected}
              onClick={() => {
                setSelected(isSelected ? null : index);
                setChannelOverride(null);
                stickToBottom.current = true;
              }}
            >
              <span className="splitrun__cell-seq">{String(index).padStart(2, '0')}</span>
              <span className="splitrun__cell-preview">{preview}</span>
              <span className="splitrun__cell-meta">
                <span className={`splitrun__badge splitrun__badge--${status}`}>{RUN_STATUS_LABEL[status]}</span>
                <span>{runElapsed(item, now)}</span>
                {item && item.reasoningChars > 0 && <span>思 {item.reasoningChars}</span>}
                {item && item.contentChars > 0 && <span>正 {item.contentChars}</span>}
                {item && item.attempts > 1 && <span>重试 {item.attempts - 1}</span>}
              </span>
              {item?.problem && <span className="splitrun__cell-problem">{item.problem}</span>}
            </button>
          );
        })}
      </div>

      {selectedRow && (
        <div className="splitrun__detail">
          <div className="splitrun__detail-head">
            <strong>第 {selectedRow.index} 段</strong>
            <span>{selectedRow.preview}</span>
            {selectedStream ? (
              <span className="splitrun__channels">
                <button
                  type="button"
                  className={`splitrun__channel${showReasoning ? ' splitrun__channel--active' : ''}`}
                  aria-pressed={showReasoning}
                  onClick={() => { setChannelOverride('reasoning'); stickToBottom.current = true; }}
                >
                  思考 {selectedStream.reasoningChars}
                </button>
                <button
                  type="button"
                  className={`splitrun__channel${!showReasoning ? ' splitrun__channel--active' : ''}`}
                  aria-pressed={!showReasoning}
                  onClick={() => { setChannelOverride('content'); stickToBottom.current = true; }}
                >
                  正文 {selectedStream.chars}
                </button>
              </span>
            ) : (
              <span className="splitrun__detail-note">实时输出已过期，只留统计</span>
            )}
          </div>
          {selectedStream ? (
            <pre
              className="splitrun__output"
              ref={outputRef}
              onScroll={(event) => {
                const element = event.currentTarget;
                stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
              }}
            >
              {shownText ||
                (selectedStream.status === 'running'
                  ? selectedStream.reasoningChars > 0
                    ? '模型正在思考，正文还没开始…'
                    : '等待模型返回…'
                  : '没有收到正文')}
            </pre>
          ) : (
            <div className="splitrun__detail-note">
              {selectedRow.run
                ? `耗时 ${runElapsed(selectedRow.run, now)} · 思考 ${selectedRow.run.reasoningChars} 字 · 正文 ${selectedRow.run.contentChars} 字`
                : '这一段还没有运行记录'}
            </div>
          )}
          {selectedStream?.error && <div className="notice notice--error">{selectedStream.error}</div>}
        </div>
      )}

      <div className="splitrun__actions">
        {active ? (
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            取消拆镜
          </button>
        ) : (
          <button type="button" className="btn btn--primary" onClick={onReview}>
            查看结果并写入
          </button>
        )}
        <span className="splitrun__hint">关掉这个窗口不会中断，任务页随时能回来看。</span>
      </div>
    </div>
  );
}