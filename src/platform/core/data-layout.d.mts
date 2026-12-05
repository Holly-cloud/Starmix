export const LAYOUT_VERSION: number;

export interface DataLayout {
  root: string;
  dbDir: string;
  database: string;
  dbWal: string;
  dbShm: string;
  media: string;
  configDir: string;
  config: string;
  secrets: string;
  skills: string;
  workflows: string;
  prompts: string;
  backups: string;
  layoutFile: string;
}

export function resolveDataRoot(input: {
  userData: string;
  env?: NodeJS.ProcessEnv;
}): string;

export function dataLayout(root: string): DataLayout;

export function insideRoot(target: string, root: string): boolean;

export function defaultUserDataBase(options?: {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): string;

export function defaultDevUserDataBase(options?: {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): string;

export function defaultDevDataRoot(options?: {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): string;
