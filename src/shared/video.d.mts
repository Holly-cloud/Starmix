export interface VideoCaps {
  maxSeconds: number;
  resolution: string;
  ratioMode: 'word' | 'ratio';
}

export interface SegmentPromptShot {
  durationMs: number;
  shotSize?: string | null;
  camera?: string | null;
  action: string;
  dialogue?: string | null;
  sfx?: string | null;
}

export interface SegmentPromptAsset {
  name: string;
  role?: string | null;
  description?: string | null;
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
  shots: SegmentPromptShot[];
  assets?: SegmentPromptAsset[];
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
export function trimPrompt(text: string): string;
