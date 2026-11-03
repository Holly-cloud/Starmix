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
  /** 表演模式；Q版头面 / 橡皮管 会在提示词末尾带同款风格尾 */
  performanceMode?: string | null;
  shots: SegmentPromptShot[];
  assets?: SegmentPromptAsset[];
}

export const DEFAULT_CAPS: VideoCaps;
export const PROMPT_LIMIT: number;

export function capsOf(model: string, override?: number | null): VideoCaps;
export function ratioOf(aspectRatio: string, ratioMode: 'word' | 'ratio'): {
  value: string;
  note: string | null;
};
export function buildSegmentPrompt(input: SegmentPromptInput): string;
export function trimPrompt(text: string): string;
