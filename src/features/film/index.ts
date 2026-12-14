// 画域（成片）门面：视频提示词拼装、参考图选择、生成与成片查询。
// 域外（src/main、src/qa）只 import 这里，不 import main/ 下的实现。
export { buildEpisodeCanvasSeed } from './main/seed/episode-seed';
export {
  cancelSegmentVideo,
  generateSegmentVideo,
  previewSegmentPrompt,
  recoverVideoJob,
} from './main/generate/video';
export { getCanvasBoard } from './main/store/board';
export {
  deleteCanvasOutput,
  readOutputWorkflow,
  selectCanvasOutput,
} from './main/store/outputs';
export {
  previewSegmentReferences,
  saveSegmentReferenceSelection,
  setSegmentReferenceSkip,
} from './main/store/references';
export { registerFilmIpc } from './main/ipc';
