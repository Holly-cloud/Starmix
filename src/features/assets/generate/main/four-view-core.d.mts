export interface SceneFourViewValue {
  structure: string;
  materials: string;
  light: string;
  views: Record<string, string>;
}

export const SCENE_VIEWS: Array<{ key: string; label: string }>;
export function normalizeSceneFourView(payload: unknown): SceneFourViewValue;
export function compileSceneFourViewText(value: SceneFourViewValue): string;
