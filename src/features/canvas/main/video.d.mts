export interface VideoCaps {
  maxSeconds: number;
  resolution: string;
  ratioMode: 'word' | 'ratio';
}

export interface SegmentPromptShot {
  durationMs: number;
  shotSize?: string | null;
  camera?: string | null;
  lighting?: string | null;
  mood?: string | null;
  action: string;
  dialogue?: string | null;
  sfx?: string | null;
}

export interface SegmentPromptAsset {
  name: string;
  role?: string | null;
  description?: string | null;
  /** 看图生成的一句外形描述，优先于 description */
  brief?: string | null;
}

export interface SegmentPromptInput {
  seq: number;
  title: string;
  durationTarget: number;
  aspectRatio: string;
  carryIn?: string | null;
  carryOut?: string | null;
  /** 段级武戏设定：能量锁定、技能表、群体结构、朝向句（COCO-39） */
  combatBible?: string | null;
  /** 表演模式；Q版头面 / 橡皮管 会在提示词末尾带同款风格尾 */
  performanceMode?: string | null;
  /** 项目统一画风的完整提示词；未配置时传入中性约束。 */
  stylePrompt?: string | null;
  /** 项目画风媒介，用于 H3 的英文开场方向。 */
  styleMedium?: string | null;
  shots: SegmentPromptShot[];
  assets?: SegmentPromptAsset[];
  /** 这次生成带了几张参考图；>0 时提示词要求按图保持一致 */
  referenceCount?: number;
}

/** H3 拼装额外要的两条音轨与参考图数量 */
export interface H3PromptInput extends SegmentPromptInput {
  soundscape?: string | null;
  music?: string | null;
}

export const DEFAULT_CAPS: VideoCaps;
export const PROMPT_LIMIT: number;

export function capsOf(model: string, override?: number | null): VideoCaps;
/** 本地 ComfyUI 没有模型档位，只认服务设置里的秒数；留空按 30 秒 */
export function comfyCapsOf(override?: number | null): VideoCaps;
export function ratioOf(aspectRatio: string, ratioMode: 'word' | 'ratio'): {
  value: string;
  note: string | null;
};
export function buildSegmentPrompt(input: SegmentPromptInput): string;
export function buildH3Prompt(input: H3PromptInput): string;
export function trimPrompt(text: string): string;
