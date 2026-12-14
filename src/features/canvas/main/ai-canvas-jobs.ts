// 画布生成任务的短期账本：主进程知道每个请求到了哪一步，界面重开时才能接回结果。
//
// 任务只活在主进程内存里；日志另落 userData/logs/ai-canvas/，主进程重启后仍能查。
// 这里不保存提示词与 API Key，日志只写阶段、任务号与脱敏后的错误。

import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { userDataRoot } from '../../../platform/core/app-paths';
import type {
  AiCanvasGenerationLog,
  AiCanvasGenerationStatus,
  AiCanvasMediaResult,
} from '../contract';

type JobKind = 'image' | 'video';
type JobState = 'running' | 'done' | 'error' | 'cancelled';

interface AiCanvasJob {
  requestId: string;
  kind: JobKind;
  projectId: string;
  nodeId: string;
  providerName: string;
  model: string;
  startedAt: number;
  state: JobState;
  finishedAt?: number;
  result?: AiCanvasMediaResult;
  error?: string;
  promise?: Promise<AiCanvasMediaResult>;
  log: (line: string) => void;
}

export interface AiCanvasJobInput {
  requestId: string;
  kind: JobKind;
  projectId: string;
  nodeId: string;
  providerName: string;
  model: string;
  baseUrl?: string;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_JOBS = 60;
const LOG_TAIL_BYTES = 64 * 1024;

const jobs = new Map<string, AiCanvasJob>();

function logDir(): string {
  return path.join(userDataRoot(), 'logs', 'ai-canvas');
}

function logFile(requestId: string): string | null {
  if (!REQUEST_ID.test(requestId)) return null;
  return path.join(logDir(), `${requestId}.log`);
}

function timeText(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 每个请求一条串行写队列，保证日志顺序与服务端阶段一致。 */
function createWriter(requestId: string): (line: string) => void {
  let queue = Promise.resolve();
  let ready = false;
  return (message: string) => {
    const file = logFile(requestId);
    if (!file) return;
    const line = `${timeText(Date.now())} ${message}\n`;
    queue = queue.then(async () => {
      if (!ready) {
        await mkdir(logDir(), { recursive: true });
        ready = true;
      }
      await appendFile(file, line, 'utf8');
    }).catch(() => undefined);
  };
}

function trimJobs(): void {
  if (jobs.size <= MAX_JOBS) return;
  const finished = [...jobs.values()]
    .filter((job) => job.state !== 'running')
    .sort((left, right) => left.startedAt - right.startedAt);
  for (const job of finished) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(job.requestId);
  }
}

export function beginAiCanvasJob(input: AiCanvasJobInput): { log: (line: string) => void } {
  if (!REQUEST_ID.test(input.requestId)) throw new Error('生成请求号不合法');
  const log = createWriter(input.requestId);
  const job: AiCanvasJob = {
    ...input,
    startedAt: Date.now(),
    state: 'running',
    log,
  };
  jobs.set(input.requestId, job);
  trimJobs();
  log(`开始生成${input.kind === 'image' ? '图片' : '视频'} · ${input.providerName}`
    + `${input.baseUrl ? ` · 接口 ${input.baseUrl}` : ''} · 模型 ${input.model} · 节点 ${input.nodeId}`);
  return { log };
}

export function trackAiCanvasJobPromise(requestId: string, promise: Promise<AiCanvasMediaResult>): void {
  const job = jobs.get(requestId);
  if (job) job.promise = promise;
}

export function finishAiCanvasJob(
  requestId: string,
  outcome: { state: 'done' | 'error' | 'cancelled'; result?: AiCanvasMediaResult; error?: string },
): void {
  const job = jobs.get(requestId);
  if (!job) return;
  job.state = outcome.state;
  job.finishedAt = Date.now();
  job.result = outcome.result;
  job.error = outcome.error;
  if (outcome.state === 'done') job.log('生成完成');
  else if (outcome.state === 'cancelled') job.log('已取消');
}

export function getAiCanvasGenerationStatus(requestId: string): AiCanvasGenerationStatus {
  const job = jobs.get(requestId);
  if (!job) {
    return { requestId, kind: null, state: 'unknown', startedAt: null, finishedAt: null };
  }
  return {
    requestId,
    kind: job.kind,
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
    ...(job.result ? { result: job.result } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
}

/** 等原任务结束；没有任务或已结束时直接返回当前快照。 */
export async function awaitAiCanvasGeneration(requestId: string): Promise<AiCanvasGenerationStatus> {
  const job = jobs.get(requestId);
  if (job?.promise) await job.promise.catch(() => undefined);
  return getAiCanvasGenerationStatus(requestId);
}

export async function readAiCanvasGenerationLog(requestId: string): Promise<AiCanvasGenerationLog> {
  const file = logFile(requestId);
  if (!file) throw new Error('生成请求号不合法');
  try {
    const info = await stat(file);
    const text = await readFile(file, 'utf8');
    return {
      text: text.length > LOG_TAIL_BYTES ? text.slice(-LOG_TAIL_BYTES) : text,
      updatedAt: info.mtimeMs,
    };
  } catch {
    return { text: '', updatedAt: null };
  }
}
