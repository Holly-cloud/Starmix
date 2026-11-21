// 拆镜域 main 侧唯一门面。域外（core/ipc、qa、render/tasks 等）只 import 这里，
// 不 import 域内实现；域内实现也不反向 import 域外业务，存储原语经 shot 域仓库接口注入。
export * from './read';
export { applySplit } from './main/apply';
export { applySplitChecked } from './main/split-check';
export { splitSegment } from './main/generate';
export { getSplitPreparation } from './main/preparation';
export { cancelSplitSnapshot, prepareSplitSnapshot } from './main/splitplan';
export {
  cancelSplitJob,
  getSplitJob,
  getSplitJobRun,
  markSplitJobApplied,
  retrySplitJob,
  startSplitJob,
} from './main/splitjob';
export { validatePlannedDraft, validateSplitCoverage } from './main/validate.mjs';
export { sealSplitSnapshot, splitSnapshotView, captureSplitSnapshot, saveSplitAnalysis, discardSplitAnalysis } from './main/split-snapshots';