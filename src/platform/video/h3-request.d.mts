export interface MinimaxH3Body {
  model: string;
  prompt: string;
  aspectRatio: string;
  resolution: string;
  duration: number;
  promptSkill: boolean;
  replyType: 'async';
  images?: string[];
  audios?: string[];
  firstFrame?: string;
  lastFrame?: string;
  seed?: number;
}

export declare function buildMinimaxH3Body(input: {
  prompt: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  images?: string[];
  audios?: string[];
  firstFrame?: string | null;
  lastFrame?: string | null;
  seed?: number | null;
}): Record<string, unknown>;

export declare function isMinimaxH3(modelName: string | null | undefined): boolean;
