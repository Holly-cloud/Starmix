// 画域（成片）门面：视频提示词拼装、参考图选择、生成与成片查询。
// 域外（src/main、src/qa）只 import 这里，不 import main/ 下的实现。
export {
  buildEpisodeCanvasSeed,
  cancelSegmentVideo,
  deleteCanvasOutput,
  generateSegmentVideo,
  getCanvasBoard,
  previewSegmentPrompt,
  previewSegmentReferences,
  recoverVideoJob,
  readOutputWorkflow,
  saveSegmentReferenceSelection,
  selectCanvasOutput,
  setSegmentReferenceSkip,
} from './main/video-gen';
export { registerFilmIpc } from './main/ipc';
