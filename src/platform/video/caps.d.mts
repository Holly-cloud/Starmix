export interface VideoCaps {
  maxSeconds: number;
  resolution: string;
  ratioMode: 'word' | 'ratio';
}

export const DEFAULT_CAPS: VideoCaps;

export function capsOf(model: string, override?: number | null): VideoCaps;
/** 本地 ComfyUI 没有模型档位，只认服务设置里的秒数；留空按 30 秒 */
export function comfyCapsOf(override?: number | null): VideoCaps;
export function ratioOf(aspectRatio: string, ratioMode: 'word' | 'ratio'): {
  value: string;
  note: string | null;
};
