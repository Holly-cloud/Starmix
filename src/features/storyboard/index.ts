// 拆镜域 main 侧唯一门面。域外（src/main/ipc、src/qa 等）只 import 这里，
// 不 import 域内实现；域内实现也不反向 import 域外业务，存储原语收在 shots.ts。
export * from './read';
export { registerStoryboardIpc } from './main/ipc';
export { applySplit, insertSplitItemIntoSegmentSet } from './main/store/apply';
export { applySplitChecked } from './main/check/split-check';
export { splitSegment } from './main/generate/generate';
export { getSplitEngineState, getSplitPreparation } from './main/plan/preparation';
export { cancelSplitSnapshot, prepareSplitSnapshot } from './main/plan/split-plan';
export {
  cancelSplitJob,
  getSplitJob,
  getSplitJobRun,
  markSplitJobApplied,
  regenerateSetSegment,
  retrySplitJob,
  startSplitJob,
} from './main/generate/split-job';
export { validatePlannedDraft, validateSplitCoverage } from './main/check/validate.mjs';
export { sealSplitSnapshot, splitSnapshotView, captureSplitSnapshot, saveSplitAnalysis, discardSplitAnalysis } from './main/store/split-snapshots';