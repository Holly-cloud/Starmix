export interface NewApiVideoBodyInput {
  model: string;
  prompt: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  images?: string[];
  audios?: string[];
}

export interface NewApiVideoBody {
  model: string;
  prompt: string;
  seconds: number;
  resolution: string;
  ratio: string;
  images?: string[];
  audios?: string[];
}

export interface NewApiPollState {
  status: string;
  progress: number | null;
  message: string | null;
}

export declare function buildNewApiVideoBody(input: NewApiVideoBodyInput): NewApiVideoBody;

export declare function newApiTaskId(payload: unknown): string | null;

export declare function newApiErrorMessage(payload: unknown): string | null;

export declare function newApiPollState(payload: unknown): NewApiPollState;
