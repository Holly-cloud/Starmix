export interface CanvasVideoCapability {
  minSeconds: number;
  maxSeconds: number;
  resolutions: string[];
  defaultResolution: string;
  ratios: string[];
  defaultRatio: string;
  /** 该分辨率下的时长上限，如 { '1080p': 10 } */
  resolutionMaxSeconds: Record<string, number>;
  /** 支持的首尾帧角色；空数组表示只吃普通参考图 */
  frameRoles: ('first_frame' | 'last_frame')[];
  maxImageReferences: number;
  /** 提示词可改写为 MiniMax H3 结构 */
  promptSkill: boolean;
}

export function canvasVideoCapability(provider: {
  model?: string | null;
  params?: { videoBackend?: string | null; videoMaxSeconds?: number | null };
}): CanvasVideoCapability;
