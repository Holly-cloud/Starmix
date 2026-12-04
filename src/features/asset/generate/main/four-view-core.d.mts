export interface SceneFourViewValue {
  structure: string;
  materials: string;
  light: string;
  views: Record<string, string>;
}

export interface FourViewBitmapInput {
  bitmap: ArrayLike<number>;
  width: number;
  height: number;
}

export interface FourViewDivider {
  index: number;
  ratio: number;
}

export interface FourViewValidation {
  valid: boolean;
  reason: string;
  vertical?: FourViewDivider;
  horizontal?: FourViewDivider;
}

export interface FourViewCropRect {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const SCENE_VIEWS: Array<{ key: string; label: string }>;
export const SCENE_VIEW_KEYS: string[];
export function viewLabelOf(key: string): string;
export function normalizeSceneFourView(payload: unknown): SceneFourViewValue;
export function compileSceneFourViewText(value: SceneFourViewValue): string;
export function validateFourViewBitmap(input: FourViewBitmapInput): FourViewValidation;
export function fourViewCropRects(
  width: number,
  height: number,
  verticalIndex: number,
  horizontalIndex: number,
  inset?: number,
): FourViewCropRect[];
