export interface NewApiVideoBodyInput {
  model: string;
  prompt: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  image?: string | null;
  seed?: number | null;
}

export interface NewApiVideoBody {
  model: string;
  prompt: string;
  duration: number;
  metadata: { aspect_ratio: string; resolution: string };
  image?: string;
  seed?: number;
}

export interface NewApiPollState {
  status: string;
  url: string | null;
  message: string | null;
}

export declare function buildNewApiVideoBody(input: NewApiVideoBodyInput): NewApiVideoBody;

export declare function newApiTaskId(payload: unknown): string | null;

export declare function newApiErrorMessage(payload: unknown): string | null;

export declare function newApiPollState(payload: unknown): NewApiPollState;
