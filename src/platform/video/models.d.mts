export interface VideoModel {
  id: string;
  label: string;
  match: RegExp;
  /** 画布词表的画幅，按展示顺序 */
  ratios: string[];
  resolutions: string[];
  defaultResolution: string;
  maxSeconds: number;
  /** 该分辨率下的时长上限，如 { '1080p': 10 } */
  resolutionMaxSeconds: Record<string, number>;
  inputs: { images: number; audios: number; firstLastFrame: boolean };
  promptSkill: boolean;
}

export declare const VIDEO_MODELS: VideoModel[];

export declare function videoModelOf(name: string | null | undefined): VideoModel | null;

export declare function knownVideoModels(): Array<{ id: string; label: string }>;

export declare function ratioValueOf(aspectRatio: string, model: VideoModel | null): string;

export interface NormalizedVideoSettings {
  durationSeconds: number;
  resolution: string;
  aspectRatio: string;
  problems: string[];
  notes: string[];
}

export declare function normalizeVideoSettings(
  model: VideoModel | null,
  values: { durationSeconds?: unknown; resolution?: unknown; aspectRatio?: unknown },
): NormalizedVideoSettings;

export declare function videoInputProblems(
  model: VideoModel | null,
  counts: { images: number; audios: number; firstFrame: boolean; lastFrame: boolean },
): string[];
