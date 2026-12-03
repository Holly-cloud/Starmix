// 文域（剧本稿）门面：小说解析与分集拼装、剧本稿读写与转换。
// 域外（src/main、src/qa、其他域）只 import 这里，不 import main/ 下的实现。
export {
  convertScreenplay,
  effectiveScriptHash,
  getScreenplay,
  saveScreenplay,
} from './main/screenplay';
export { assembleScript, cleanChapterTitle, groupIntoEpisodes, parseNovel } from './main/novel.mjs';
export { detectChapterFormat } from './main/chapter-detect';
export type { EpisodeGroup, NovelChapter, ParsedNovel } from './main/novel.mjs';
export type { ChapterFormat } from './contract';
