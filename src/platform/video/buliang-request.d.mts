export interface BuliangVideoBodyInput {
  model: string;
  prompt: string;
  aspectRatio: string;
  resolution: string;
  durationSeconds: number;
  images?: string[];
  audios?: string[];
}

export interface BuliangVideoBody {
  model: string;
  prompt: string;
  duration: number;
  resolution: string;
  ratio: string;
  images?: Array<{ url: string; role?: string }>;
  audios?: Array<{ url: string; role?: string }>;
}

export declare function buildBuliangVideoBody(input: BuliangVideoBodyInput): BuliangVideoBody;

export declare function buliangTaskId(payload: unknown): string | null;
