// 拆镜域对外公共契约：常量、模式与校验类型。域外 renderer 与 platform 只经这里取用，
// 不 import 域内实现。业务实体类型仍在全局 shared/contract（共享接口层）。
export {
  CAMERA_MAX,
  DIALOGUE_CHARS_PER_SECOND,
  MAX_CAST_PER_SHOT,
  MAX_MISSING_PER_SEGMENT,
  SHOT_LIGHTING_MAX,
  SHOT_MOOD_MAX,
  SHOT_LINE_BUDGET,
  TARGETS,
  capacityOf,
  expectedShots,
  fitDurations,
  isDraftWritable,
  recommendSegments,
} from './main/split.mjs';
export {
  DIALOGUE_MODES,
  PERFORMANCE_MODES,
  PERFORMANCE_LABEL,
  isDefaultModes,
  isDialogueMode,
  isPerformanceMode,
  modeSummary,
  parseModeSections,
  pickModeSections,
} from './main/modes.mjs';
export type { DialogueMode, PerformanceMode } from './main/modes.mjs';
export { KNOWN_CHECKS, runChecks } from './main/validate.mjs';
export type { CheckRule } from './main/validate.mjs';