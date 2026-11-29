// 视频生成后端：同一件事（「把一段分镜变成一条片子」）的不同实现。
//
// 为什么要有这一层：
//   线上视频 API 走「提交任务 → 轮询 → 下载」，
//   本地 ComfyUI 走「提交工作流 → WebSocket 监听 → 取产物」，
//   两者协议完全不同，但上层要的只有一件事：给提示词和参数，拿到一段视频。
//
// 所以 video-gen.ts 只认 VideoBackend 接口，具体协议由各后端自己实现。
// 加新的线上厂商 → 在 videobackends-api.ts 里加参数分支，不动这里的接口。
// 加一种新协议（比如本地模型）→ 新写一个实现文件，在 registry 里登记。

import type { ProviderParams } from '../contract';
import type { VideoBackend as VideoBackendId } from '../contract';

/** 一次视频生成的入参（上层给，已是最终形态） */
export interface VideoRequest {
  /** 段落提示词 */
  prompt: string;
  /** 段长（秒） */
  durationSeconds: number;
  /** 画幅比例，如 '16:9' */
  aspectRatio: string;
  /** 分辨率档位，如 '1080P' */
  resolution: string;
  /** 本次用哪个模型；null / 空 = 用服务里填的模型名 */
  model?: string | null;
  /** 参考图的本地绝对路径 */
  referenceImages: string[];
  /** 参考音频的本地绝对路径；minimax-h3 最多 3 段 */
  referenceAudios?: string[];
  /** 首尾帧模式：与参考图、参考音频互斥，且必须成对 */
  firstFrame?: string | null;
  lastFrame?: string | null;
  /** 随机种子，不填由服务决定 */
  seed?: number | null;
}

/** 一次视频生成的产出 */
/** 生成这条片子时用的工作流，留给事后追溯 */
export interface WorkflowTrace {
  /** 工作流模板 id */
  id: string;
  /** 给人看的名字，如「视频生成 · minimax_h3_ref2va」 */
  name: string;
  /** 真正提交给后端的那份工作流（参数已填好） */
  api: Record<string, unknown>;
  /** 用户在工作流面板里改过的参数 */
  overrides: Record<string, unknown>;
  /** 这次填进去的参考图（本地绝对路径，或远端文件名） */
  referenceImages: string[];
}

export interface VideoResult {
  /** 视频字节 */
  buffer: Buffer;
  /** 扩展名，含点，如 '.mp4' */
  ext: string;
  /** 远端任务号，写进 outputs.provider_task_id 便于追查 */
  taskId: string;
  /** 远端地址（本地后端没有就 null） */
  remoteUrl: string | null;
  /** 实际产出的宽高，不认识就 null */
  width: number | null;
  height: number | null;
  /** 实际时长（毫秒），不认识就 null */
  durationMs: number | null;
  /** 本地工作流后端才有：这次用的什么工作流 */
  workflow?: WorkflowTrace;
}

/** 进度回调 */
export interface VideoProgress {
  /** 0-100 */
  percent: number;
  /** 一句话说明当前在做什么，界面会显示 */
  note: string | null;
}

export interface VideoGenerateOptions {
  /** 已经提交过的远端任务号；线上后端只轮询和下载，不再次 POST。 */
  existingTaskId?: string | null;
  /** 远端接受任务后立即回调，调用方必须在开始轮询前持久化。 */
  onAccepted?: (taskId: string) => void;
}

/** 后端上下文：调用方给后端的全部信息 */
export interface VideoBackendContext {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  params: ProviderParams;
  /** 取消信号 */
  signal: AbortSignal;
}

/** 视频后端接口 */
export interface VideoBackend {
  /** 后端标识，对应 ProviderParams.videoBackend */
  readonly id: VideoBackendId;
  /**
   * 能不能接这一段：返回 null 表示能，字符串是不能的原因。
   * 用于在点生成之前就把「太长了」「没有工作流」这类话说清楚。
   */
  check(request: VideoRequest): string | null;
  /** 执行生成 */
  generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    options?: VideoGenerateOptions,
  ): Promise<VideoResult>;
  /** 连通性测试，返回给设置页 */
  test(ctx: VideoBackendContext): Promise<VideoTestResult>;
}

/** 连通性测试的结果 */
export interface VideoTestResult {
  ok: boolean;
  /** 往返耗时（毫秒），测不出来就 null */
  latencyMs: number | null;
  message: string;
  detail: string | null;
}
