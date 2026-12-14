// 「文」域公共契约：原文、集、导入与剧本稿的类型与通道名；域外只经这里取用。
// 剧本稿的统计与查看类型在 screenplay/contract.ts，这里只转发。

import type { ChapterFormat } from './screenplay/contract';

export type {
  ChapterFormat,
  LineMark,
  ScreenplayStats,
  ScreenplayView,
  ScreenplaySaveResult,
  ScreenplayConvertResult,
  ScreenplayProgress,
} from './screenplay/contract';

export const WRITING_IPC = {
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsRename: 'projects:rename',
  projectsDelete: 'projects:delete',
  episodesList: 'episodes:list',
  pickTextFile: 'dialog:pick-text',
  importParse: 'import:parse',
  importPlan: 'import:plan',
  importApply: 'import:apply',
  episodeDetail: 'episode:detail',
  episodeSaveScript: 'episode:save-script',
  episodeSetAspect: 'episode:set-aspect',
  screenplayGet: 'screenplay:get',
  screenplaySave: 'screenplay:save',
  screenplayConvert: 'screenplay:convert',
  screenplayCancel: 'screenplay:cancel',
  screenplayProgress: 'screenplay:progress',
} as const;

export type EpisodeStage = 'empty' | 'scripted' | 'storyboarded' | 'rendered';

export interface ProjectSummary {
  id: string;
  name: string;
  /** 这个项目下有几集，给项目列表显示 */
  episodeCount: number;
  /** 资产是项目级的，删项目前要让人知道会带走多少个 */
  assetCount: number;
  createdAt: number;
  /** 最近一次改动（改名、导入新集）；项目列表按它倒序 */
  updatedAt: number;
}

export interface ProjectCreateInput {
  name: string;
}

export interface ProjectDeleteResult {
  episodes: number;
  assets: number;
  /** 实际删掉的媒体文件数（定妆图、视频） */
  files: number;
  /** 删不掉的目录数：文件被别的程序占着时会出现 */
  stuck: number;
}

export interface EpisodeSummary {
  id: string;
  projectId: string;
  seq: number;
  title: string;
  durationTarget: number;
  aspectRatio: string;
  resolution: string;
  /** 由数据推导，不存状态机（ADR #1） */
  stage: EpisodeStage;
  has: {
    /** 有原文（小说导入或手写），仅作为改编来源 */
    script: boolean;
    /** 有剧本稿：图 / 镜 / 画的生产前提，原文不能直接进入后续环节 */
    screenplay: boolean;
    assets: boolean;
    segments: boolean;
    video: boolean;
  };
  counts: {
    segments: number;
    shots: number;
    assets: number;
    videos: number;
  };
  /** 标黄计数（ADR #2）：上游变过、下游尚未重做 */
  stale: {
    assets: number;
    images: number;
    segments: number;
    shots: number;
    outputs: number;
  };
}

// ---------------- 「文」：导入与剧本 ----------------

export type ImportMode = 'append' | 'overwrite';

export interface ParsedNovelInfo {
  /** 主进程里的草稿句柄：正文不来回传，避免几 MB 文本走 IPC */
  token: string;
  fileName: string;
  charCount: number;
  chapterCount: number;
  chapters: Array<{ seq: number; title: string; charCount: number; preview: string }>;
  /** 这次切章用的格式：模型判断出的标题模板与首章行号 */
  detection: ChapterFormat;
}

export interface ImportSummary {
  added: number;
  replaced: number;
  deleted: number;
  manualEditsLost: number;
  segmentsAffected: number;
  videosAffected: number;
}

export interface ImportResult {
  batchId: string;
  summary: ImportSummary;
}

export interface EpisodeDetail {
  id: string;
  seq: number;
  title: string;
  scriptText: string;
  charCount: number;
  updatedAt: number;
  durationTarget: number;
  aspectRatio: string;
  resolution: string;
  chapterFrom: number;
  chapterTo: number;
  chapters: Array<{ seq: number; title: string; charCount: number }>;
  counts: { segments: number; shots: number; assets: number; videos: number };
  stale: { assets: number; images: number; segments: number; outputs: number };
  /** 剧本与「原文按章拼装」不一致 = 手工改过，覆盖导入会冲掉 */
  manualEdits: boolean;
}

export interface SaveScriptResult {
  hash: string;
  charCount: number;
  changed: boolean;
}

// ---------------- 「文」：剧本稿（小说 → 剧本） ----------------
//
// 剧本稿是派生物：原文永远保留，剧本稿只负责两件事——
// 1. 让台词以「角色：台词」的形式存在，段数才有得算（台词容量 55/73/110）。
// 2. 让分镜拿到场景与动作，而不是一段散文。
//
// 台词来源标记（COCO-23，已批准）：保留 / 改写 / 新增。
// 保留不标记；改写与新增在行尾写 ※改写 / ※新增，便于逐条核对。
// ※切分 已停用（2026-11-02 用户裁定：长台词改为改写），旧稿里出现的按改写计。

export type ScriptSource = 'novel' | 'screenplay';
