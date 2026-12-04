export type StarmixFrameRole = 'first_frame' | 'last_frame';

/** 画布参数面板要显示的服务能力，由宿主按 Starmix 视频能力表给出 */
export interface StarmixVideoCapability {
  minSeconds: number;
  maxSeconds: number;
  resolutions: string[];
  defaultResolution: string;
  ratios: string[];
  defaultRatio: string;
  /** 该分辨率下的时长上限，如 { '1080p': 10 } */
  resolutionMaxSeconds: Record<string, number>;
  /** 空数组表示只吃普通参考图 */
  frameRoles: StarmixFrameRole[];
  maxImageReferences: number;
  /** 提示词可改写为 MiniMax H3 结构 */
  promptSkill: boolean;
}

export interface StarmixMediaPreset {
  id: string;
  name: string;
  model: string;
  video?: StarmixVideoCapability;
}

export interface StarmixPresetList {
  image: StarmixMediaPreset[];
  video: StarmixMediaPreset[];
  /** 节点没选服务时实际会用的那条 */
  defaultVideoId: string | null;
}

export interface StarmixHost {
  listMediaPresets?: () => Promise<StarmixPresetList>;
}

export function starmixHost(): StarmixHost | undefined {
  return (window as unknown as { starmixCanvas?: StarmixHost }).starmixCanvas;
}

/** 宿主是否在 Starmix 里运行；为 false 时保留上游的模型、插件与原生应用入口。 */
export function hasStarmixHost(): boolean {
  return Boolean(starmixHost());
}
