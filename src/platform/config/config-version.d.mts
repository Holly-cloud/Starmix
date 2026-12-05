export const SUPPORTED_CONFIG_VERSION: number;

export function configVersionProblem(raw: unknown): {
  tooNew: boolean;
  version: number | null;
  message: string;
};
