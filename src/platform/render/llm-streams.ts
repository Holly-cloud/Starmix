// 流式大模型请求的实时输出登记处。
//
// llm.ts 每开始一条流式请求就登记一个会话，收到的增量文本直接写进来；
// 顶栏小窗口通过 IPC 订阅这些增量，所以不管任务从哪一页发起都能看。
// 这里不碰 Electron，也不写库：进程退出即清空。

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { LlmStreamEvent, LlmStreamSession, LlmStreamStatus, LlmStreamView, LlmTask } from '../contract';

interface InternalSession extends LlmStreamSession {
  text: string;
  /** 尚未推给渲染进程的正文增量 */
  pending: string;
  reasoningText: string;
  /** 尚未推给渲染进程的思考增量 */
  pendingReasoning: string;
  flushTimer: ReturnType<typeof setTimeout> | null;
}

export interface LlmStreamHandle {
  readonly id: string;
  /** 收到一段正文增量 */
  push(piece: string): void;
  /** 收到一段思考增量；思考模型会先吐很久这个，再吐正文 */
  pushReasoning(piece: string): void;
  finish(status: Exclude<LlmStreamStatus, 'running'>, error?: unknown): void;
}

const MAX_TEXT = 200_000;
const KEEP_FINISHED_MS = 10 * 60_000;
const MAX_SESSIONS = 30;

const sessions = new Map<string, InternalSession>();
const emitter = new EventEmitter();
emitter.setMaxListeners(20);

function previewOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 140 ? `${flat.slice(-140)}…` : flat;
}

function snapshot(session: InternalSession): LlmStreamSession {
  return {
    id: session.id,
    task: session.task,
    label: session.label,
    detail: session.detail,
    key: session.key,
    providerName: session.providerName,
    status: session.status,
    chars: session.chars,
    reasoningChars: session.reasoningChars,
    startedAt: session.startedAt,
    updatedAt: session.updatedAt,
    error: session.error,
  };
}

function emit(
  type: LlmStreamEvent['type'],
  session: InternalSession,
  append: string,
  fromChars: number,
  channel: LlmStreamEvent['channel'],
): void {
  emitter.emit('event', { type, session: snapshot(session), channel, fromChars, append } satisfies LlmStreamEvent);
}

function prune(): void {
  const cutoff = Date.now() - KEEP_FINISHED_MS;
  for (const [id, session] of sessions) {
    if (session.status !== 'running' && session.updatedAt < cutoff) sessions.delete(id);
  }
  if (sessions.size <= MAX_SESSIONS) return;
  const oldest = [...sessions.values()]
    .filter((session) => session.status !== 'running')
    .sort((a, b) => a.startedAt - b.startedAt);
  for (const session of oldest) {
    if (sessions.size <= MAX_SESSIONS) break;
    sessions.delete(session.id);
  }
}

export function startLlmStream(meta: {
  task: LlmTask;
  label: string;
  detail?: string | null;
  key?: string | null;
  providerName: string;
}): LlmStreamHandle {
  prune();
  const now = Date.now();
  const session: InternalSession = {
    id: `lls_${randomUUID()}`,
    task: meta.task,
    label: meta.label,
    detail: meta.detail ?? null,
    key: meta.key ?? null,
    providerName: meta.providerName,
    status: 'running',
    chars: 0,
    reasoningChars: 0,
    startedAt: now,
    updatedAt: now,
    error: null,
    text: '',
    pending: '',
    reasoningText: '',
    pendingReasoning: '',
    flushTimer: null,
  };
  sessions.set(session.id, session);
  emit('start', session, '', 0, 'content');

  const flush = (): void => {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = null;
    }
    if (session.pendingReasoning) {
      const append = session.pendingReasoning;
      session.pendingReasoning = '';
      emit('update', session, append, session.reasoningChars - Array.from(append).length, 'reasoning');
    }
    if (session.pending) {
      const append = session.pending;
      session.pending = '';
      emit('update', session, append, session.chars - Array.from(append).length, 'content');
    }
  };

  // 模型可能几毫秒就吐一段，节流后再推给界面，避免把 IPC 打满。
  const schedule = (): void => {
    if (session.flushTimer) return;
    session.flushTimer = setTimeout(flush, 100);
    session.flushTimer.unref?.();
  };

  const keepTail = (value: string): string => (value.length > MAX_TEXT ? value.slice(-MAX_TEXT) : value);

  return {
    id: session.id,
    push(piece: string): void {
      if (!piece || session.status !== 'running') return;
      session.text = keepTail(session.text + piece);
      session.chars += Array.from(piece).length;
      session.updatedAt = Date.now();
      session.pending += piece;
      schedule();
    },
    pushReasoning(piece: string): void {
      if (!piece || session.status !== 'running') return;
      session.reasoningText = keepTail(session.reasoningText + piece);
      session.reasoningChars += Array.from(piece).length;
      session.updatedAt = Date.now();
      session.pendingReasoning += piece;
      schedule();
    },
    finish(status: Exclude<LlmStreamStatus, 'running'>, error?: unknown): void {
      if (session.status !== 'running') return;
      if (session.flushTimer) {
        clearTimeout(session.flushTimer);
        session.flushTimer = null;
      }
      // 思考通道的剩余增量先推完，再报结束，否则界面会少掉最后一段思考
      if (session.pendingReasoning) {
        const append = session.pendingReasoning;
        session.pendingReasoning = '';
        emit('update', session, append, session.reasoningChars - Array.from(append).length, 'reasoning');
      }
      const append = session.pending;
      session.pending = '';
      session.status = status;
      session.error = error === undefined || error === null ? null : String(error).slice(0, 1200);
      session.updatedAt = Date.now();
      emit('end', session, append, session.chars - Array.from(append).length, 'content');
      prune();
    },
  };
}

export function listLlmStreams(): LlmStreamView[] {
  prune();
  return [...sessions.values()]
    .sort((a, b) => {
      if (a.status === 'running' && b.status !== 'running') return -1;
      if (a.status !== 'running' && b.status === 'running') return 1;
      return b.startedAt - a.startedAt;
    })
    .map((session) => ({ ...snapshot(session), text: session.text, reasoning: session.reasoningText, preview: previewOf(session.text) }));
}

export function onLlmStreamEvent(listener: (event: LlmStreamEvent) => void): () => void {
  emitter.on('event', listener);
  return () => emitter.off('event', listener);
}

/** 测试与退出时清空；正常使用不调用。 */
export function clearLlmStreams(): void {
  for (const session of sessions.values()) {
    if (session.flushTimer) clearTimeout(session.flushTimer);
  }
  sessions.clear();
}
