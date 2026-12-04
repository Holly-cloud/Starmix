// 视频后端注册表：按 ProviderParams.videoBackend 找到对应的实现。
//
// 加一种新协议 → 在这里登记一次，其余代码不用动。

import type { VideoBackend } from '../contract';
import { apiVideoBackend } from './videobackends-api';
import { comfyVideoBackend } from '../comfy/videobackends-comfy';
import { newApiVideoBackend } from './videobackends-newapi';
import { buliangVideoBackend } from './videobackends-buliang';
import type { VideoBackend as VideoBackendImpl } from './videobackends';

const REGISTRY: Record<VideoBackend, VideoBackendImpl> = {
  api: apiVideoBackend,
  comfy: comfyVideoBackend,
  newapi: newApiVideoBackend,
  buliang: buliangVideoBackend,
};

/** 拿到某个后端；未知类型退回 api（老配置没有这个字段） */
export function videoBackendOf(id: VideoBackend | null | undefined): VideoBackendImpl {
  return REGISTRY[id ?? 'api'] ?? apiVideoBackend;
}

/** 设置页用：列出可选的后端 */
export const VIDEO_BACKENDS: Array<{ id: VideoBackend; label: string; hint: string }> = [
  { id: 'api', label: '线上 API', hint: '提交任务后轮询下载，需要 API Key' },
  { id: 'comfy', label: '本地 ComfyUI', hint: '通过 SSH 连到跑着 ComfyUI 的机器，需要 SSH 密钥' },
  { id: 'newapi', label: 'New API 视频网关', hint: 'OpenAI 风格的 /v1/videos 任务接口，需要 API Key' },
  { id: 'buliang', label: '不良人网关', hint: 'bulk 的 /v1/videos 接口，参考素材要先上传换地址，需要 API Key' },
];

export type { VideoBackend };
