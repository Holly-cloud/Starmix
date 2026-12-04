import type { CanvasVideoCapability } from '../../platform/video/canvas-capability.mjs';

export type AiCanvasFrameRole = 'first_frame' | 'last_frame';

/** 画布参数面板要显示的服务能力；与提交时的校验共用 platform/video 的判据 */
export type AiCanvasVideoCapability = CanvasVideoCapability;

export interface AiCanvasMediaPreset {
  id: string;
  name: string;
  model: string;
  /** 只有视频服务有 */
  video?: AiCanvasVideoCapability;
}

export interface AiCanvasMediaPresetList {
  image: AiCanvasMediaPreset[];
  video: AiCanvasMediaPreset[];
  /** 节点没选服务时实际会用的那条 */
  defaultVideoId: string | null;
}
