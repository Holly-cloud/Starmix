export declare function h3SourceKey(input: {
  prompt: string;
  durationSeconds: number;
  resolution: string;
  aspectRatio: string;
  images: number;
  audios: number;
  firstFrame: boolean;
  lastFrame: boolean;
}): string;

export declare function h3ModeOf(input: {
  images: number;
  firstFrame: boolean;
  lastFrame: boolean;
}): 'T2VA' | 'FL2VA' | 'Ref2VA';

export declare function isH3PromptModel(modelName: string | null | undefined): boolean;

export declare function cleanH3Prompt(raw: string | null | undefined): string | null;

export declare function parseH3TransformOutput(raw: string | null | undefined): {
  prompt: string;
  references: Array<{ label: string; description: string }>;
} | null;
