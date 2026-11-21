import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import { releaseVersion } from '../version.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  AppInfo,
  ComfyWorkflowDetail,
  ComfyWorkflowView,
  EpisodeDetail,
  EpisodeSummary,
  ImportMode,
  ImportPlan,
  ImportResult,
  LlmTask,
  ParsedNovelInfo,
  ProjectDeleteResult,
  ProjectSummary,
  ProviderInput,
  ProviderKind,
  RevealTarget,
  SaveScriptResult,
  SegmentSaveInput,
  ShotAssetInput,
  UpdateMode,
  SplitItemInput,
  ExtractionResult,
  BackupExportResult,
  BackupPickResult,
} from '../contract';
import { BACKUP_RESTORE_WORD, IPC } from '../contract';
import { exportBackup, inspectBackup, restoreBackup } from './backup';
import { resolveDatabasePath } from './db';
import { listEpisodes, listProjects, schemaStats } from '../../features/project/main/queries';
import { createProject, deleteProject, renameProject, updateProjectDefaults } from '../../features/project/main/projects';
import { getEpisodeDetail, saveEpisodeScript } from '../../features/project/main/episodes';
import { applyImport, parseDraft, planImport } from '../../features/project/main/importer';
import {
  addAssetAlias,
  addAssetImages,
  applyAssetExtraction,
  confirmAssetImageStyle,
  createAsset,
  createAssetVersion,
  deleteAsset,
  deleteAssetVersion,
  extractAssets,
  filterMissingAssets,
  generateAssetImage,
  generateImageBrief,
  getAssetDetail,
  getProjectAssetStyle,
  listAssets,
  previewAssetExtraction,
  previewAssetImage,
  prepareAssetPromptDraft,
  regenerateAssetPrompt,
  removeAssetAlias,
  removeAssetImage,
  renameAsset,
  saveAssetSettingNote,
  saveImageBrief,
  setActiveAssetVersion,
  setPrimaryAssetImage,
  updateAssetVersion,
  updateProjectAssetStyle,
} from '../../features/asset';
import { flaggedMissingNames } from '../../features/split';
import { createAssetUsagePort } from '../../features/canvas/main/asset-usage';
import { userDataRoot } from './app-paths';
import { mediaRoot } from './media-paths';
import { RESET_WORD, relaunchApp, resetAppData } from './reset';
import { deleteProvider, getConfigView, saveProvider, saveUpdateSettings, setBinding, setVideoProvider } from '../config/config';
import {
  comfyWorkflowDetail,
  comfyWorkflowViews,
  importComfyWorkflowFile,
  removeComfyWorkflow,
  resetAllComfyParams,
  resetComfyParam,
  resetComfySlotBindings,
  writeComfyParam,
  writeComfySlotBindings,
} from '../comfy/comfy-manager';
import {
  checkForUpdate,
  clearUpdaterCache,
  downloadUpdate,
  makeLatestYml,
  quitAndInstall,
  reloadUpdater,
  testUpdateSource,
  updateState,
  updaterCache,
} from '../updater/updater';
import { testProvider } from '../render/providers';
import {
  buildShotsMarkdown,
  createSegment,
  deleteSegment,
  deleteSegmentSet,
  getSegmentDetail,
  getShotsBoard,
  listAssetVersions,
  saveSegment,
  setActiveSegmentSet,
  setShotAssets,
} from '../../features/canvas/main/shots';
import { applySplitChecked } from '../../features/split';
import { getSplitPreparation, splitSegment } from '../../features/split';
import { convertScreenplay, getScreenplay, saveScreenplay } from '../../features/script/main/screenplay';
import {
  cancelSegmentVideo,
  deleteCanvasOutput,
  generateSegmentVideo,
  getCanvasBoard,
  previewSegmentPrompt,
  previewSegmentReferences,
  recoverVideoJob,
  saveSegmentReferenceSelection,
  setSegmentReferenceSkip,
  readOutputWorkflow,
  selectCanvasOutput,
} from '../../features/canvas/main/videogen';
import { activateSkill, listSkills, readSkill, resetSkillFile, saveSkillFile, skillsOverrideDir } from '../render/skills';
import { cancelTask, listTasks } from '../render/tasks';
import {
  addCreationCanvasImagesFromDialog,
  cancelCreationCanvasRun,
  getCreationCanvas,
  listCreationCanvasAssets,
  listCreationCanvasSegments,
  runCreationCanvasNode,
  saveCreationCanvas,
  saveCreationCanvasImage,
  saveCreationCanvasVideo,
} from '../../features/creation-canvas';
import type { CreationCanvasDocument } from '../contract';
import { listLlmStreams, onLlmStreamEvent } from '../render/llm-streams';
import { getSplitJob, getSplitJobRun, markSplitJobApplied, retrySplitJob, startSplitJob } from '../../features/split';
import { cancelSplitSnapshot, prepareSplitSnapshot } from '../../features/split';
import type { StartSplitJobInput } from '../contract';
import type { AssetType } from '../contract';
import type { DialogueMode, PerformanceMode } from '../../features/split/contract';
import { isDialogueMode, isPerformanceMode } from '../../features/split/contract';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asMode = (value: unknown): ImportMode => {
  if (value !== 'append' && value !== 'overwrite') throw new Error('导入模式不合法');
  return value;
};

const asNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} 必须是数字`);
  return value;
};

const asAssetType = (value: unknown): AssetType => {
  if (value === 'character' || value === 'prop' || value === 'scene') return value;
  throw new Error('资产类型不合法');
};

const asCharacterImageMode = (value: unknown): 'sheet' | 'portrait' | 'group' =>
  value === 'portrait' || value === 'group' ? value : 'sheet';

// 模式是可选参数：没传按默认值，传了但不认识就报错，不静默改成默认
const asPerformanceMode = (value: unknown): PerformanceMode => {
  if (value === undefined || value === null) return 'normal';
  if (isPerformanceMode(value)) return value;
  throw new Error('表演模式不合法');
};

const asDialogueMode = (value: unknown): DialogueMode => {
  if (value === undefined || value === null) return 'locked';
  if (isDialogueMode(value)) return value;
  throw new Error('台词模式不合法');
};

const asProviderKind = (value: unknown): ProviderKind => {
  if (value === 'llm' || value === 'image' || value === 'video') return value;
  throw new Error('服务类型不合法');
};

const asTask = (value: unknown): LlmTask => {
  if (value === 'asset-extract' || value === 'shot-split' || value === 'script-check') return value;
  throw new Error('用途不合法');
};

const asRevealTarget = (value: unknown): RevealTarget => {
  if (value === 'skills' || value === 'config' || value === 'data' || value === 'media') return value;
  throw new Error('打开目录的目标不合法');
};

export function registerIpcHandlers(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => {
    const stats = schemaStats();
    return {
      appVersion: releaseVersion(app.getVersion()),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      dbPath: resolveDatabasePath(),
      tables: stats.tables,
      views: stats.views,
    };
  });

  ipcMain.handle(IPC.projectsList, (): ProjectSummary[] => listProjects());

  ipcMain.handle(IPC.projectsCreate, (_event, input: unknown): ProjectSummary => {
    const payload = input as { name?: unknown; durationTarget?: unknown; aspectRatio?: unknown };
    return createProject({
      name: asString(payload?.name, 'name'),
      durationTarget: asNumber(payload?.durationTarget, 'durationTarget'),
      aspectRatio: asString(payload?.aspectRatio, 'aspectRatio'),
    });
  });

  ipcMain.handle(IPC.projectsRename, (_event, id: unknown, name: unknown): ProjectSummary => {
    return renameProject(asString(id, 'id'), asString(name, 'name'));
  });

  ipcMain.handle(IPC.projectsUpdateDefaults, (_event, id: unknown, input: unknown): ProjectSummary => {
    const payload = input as { durationTarget?: unknown; aspectRatio?: unknown };
    return updateProjectDefaults(asString(id, 'id'), {
      durationTarget: asNumber(payload?.durationTarget, 'durationTarget'),
      aspectRatio: asString(payload?.aspectRatio, 'aspectRatio'),
    });
  });

  ipcMain.handle(IPC.projectAssetStyle, (_event, projectId: unknown) => getProjectAssetStyle(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.projectAssetStyleUpdate, (_event, projectId: unknown, profile: unknown, hash: unknown) =>
    updateProjectAssetStyle(asString(projectId, 'projectId'), profile, typeof hash === 'string' ? hash : asString(hash, 'hash')));
  ipcMain.handle(IPC.assetImageStyleConfirm, (_event, imageId: unknown, hash: unknown) =>
    confirmAssetImageStyle(asString(imageId, 'imageId'), asString(hash, 'hash')));

  ipcMain.handle(IPC.projectsDelete, (_event, id: unknown): Promise<ProjectDeleteResult> => {
    return deleteProject(asString(id, 'id'));
  });

  ipcMain.handle(IPC.episodesList, (_event, projectId: unknown): EpisodeSummary[] => {
    if (typeof projectId !== 'string' || projectId.length === 0) return [];
    return listEpisodes(projectId);
  });

  ipcMain.handle(IPC.pickTextFile, async (): Promise<{ fileName: string; text: string } | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(parent, {
      title: '选择小说文件',
      filters: [{ name: '文本文件', extensions: ['txt', 'md', 'markdown'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;

    const filePath = result.filePaths[0];
    const text = await readFile(filePath, 'utf8');
    return { fileName: path.basename(filePath), text };
  });

  ipcMain.handle(IPC.importParse, (_event, input: unknown): ParsedNovelInfo => {
    const payload = input as { text?: unknown; fileName?: unknown };
    return parseDraft(asString(payload?.text, 'text'), asString(payload?.fileName ?? '未命名.txt', 'fileName'));
  });

  ipcMain.handle(IPC.importPlan, (_event, input: unknown): ImportPlan => {
    const payload = input as { projectId?: unknown; token?: unknown; mode?: unknown; perEpisode?: unknown };
    return planImport(
      asString(payload?.projectId, 'projectId'),
      asString(payload?.token, 'token'),
      asMode(payload?.mode),
      asNumber(payload?.perEpisode, 'perEpisode'),
    );
  });

  ipcMain.handle(IPC.importApply, (_event, input: unknown): ImportResult => {
    const payload = input as { projectId?: unknown; token?: unknown; mode?: unknown; perEpisode?: unknown };
    return applyImport(
      asString(payload?.projectId, 'projectId'),
      asString(payload?.token, 'token'),
      asMode(payload?.mode),
      asNumber(payload?.perEpisode, 'perEpisode'),
    );
  });

  ipcMain.handle(IPC.episodeDetail, (_event, episodeId: unknown): EpisodeDetail | null => {
    if (typeof episodeId !== 'string' || episodeId.length === 0) return null;
    return getEpisodeDetail(episodeId);
  });

  ipcMain.handle(IPC.episodeSaveScript, (_event, episodeId: unknown, text: unknown): SaveScriptResult => {
    return saveEpisodeScript(asString(episodeId, 'episodeId'), asString(text, 'text'));
  });

  // ---------------- 「图」 ----------------

  ipcMain.handle(IPC.assetsList, (_event, projectId: unknown) => listAssets(asString(projectId, 'projectId')));

  ipcMain.handle(IPC.assetsMissing, (_event, episodeId: unknown) => {
    const id = asString(episodeId, 'episodeId');
    return filterMissingAssets(id, flaggedMissingNames(id));
  });

  ipcMain.handle(IPC.assetDetail, (_event, assetId: unknown) => getAssetDetail(asString(assetId, 'assetId')));

  ipcMain.handle(IPC.assetCreate, (_event, input: unknown): string => {
    const payload = input as Record<string, unknown>;
    return createAsset({
      projectId: asString(payload?.projectId, 'projectId'),
      episodeId: asString(payload?.episodeId, 'episodeId'),
      type: asAssetType(payload?.type),
      name: asString(payload?.name, 'name'),
      description: asString(payload?.description, 'description'),
      isGroup: payload?.isGroup === true,
    });
  });

  ipcMain.handle(IPC.assetRename, (_event, assetId: unknown, name: unknown): void => {
    renameAsset(asString(assetId, 'assetId'), asString(name, 'name'));
  });

  ipcMain.handle(IPC.assetAliasAdd, (_event, assetId: unknown, alias: unknown): void => {
    addAssetAlias(asString(assetId, 'assetId'), asString(alias, 'alias'));
  });

  ipcMain.handle(IPC.assetAliasRemove, (_event, assetId: unknown, alias: unknown): void => {
    removeAssetAlias(asString(assetId, 'assetId'), asString(alias, 'alias'));
  });

  ipcMain.handle(IPC.assetDelete, (_event, assetId: unknown): void => {
    deleteAsset(asString(assetId, 'assetId'));
  });

  ipcMain.handle(IPC.assetVersionCreate, (_event, assetId: unknown, label: unknown): string => {
    return createAssetVersion(asString(assetId, 'assetId'), asString(label ?? '', 'label'));
  });

  ipcMain.handle(IPC.assetVersionUpdate, (_event, versionId: unknown, input: unknown): void => {
    const payload = (input ?? {}) as Record<string, unknown>;
    updateAssetVersion(asString(versionId, 'versionId'), {
      label: payload.label === undefined ? undefined : asString(payload.label, 'label'),
      description: payload.description === undefined ? undefined : asString(payload.description, 'description'),
      genPrompt:
        payload.genPrompt === undefined
          ? undefined
          : payload.genPrompt === null
            ? null
            : asString(payload.genPrompt, 'genPrompt'),
      isLocked: typeof payload.isLocked === 'boolean' ? payload.isLocked : undefined,
      promptSourceFingerprint: payload.promptSourceFingerprint === undefined ? undefined : asString(payload.promptSourceFingerprint, 'promptSourceFingerprint'),
    });
  });

  ipcMain.handle(IPC.assetVersionDelete, (_event, versionId: unknown): void => {
    deleteAssetVersion(asString(versionId, 'versionId'));
  });

  ipcMain.handle(IPC.assetSetActiveVersion, (_event, assetId: unknown, versionId: unknown): void => {
    setActiveAssetVersion(asString(assetId, 'assetId'), asString(versionId, 'versionId'));
  });

  ipcMain.handle(IPC.assetImageGenerate, (_event, versionId: unknown, mode: unknown, fingerprint: unknown) => {
    return generateAssetImage(asString(versionId, 'versionId'), asCharacterImageMode(mode), asString(fingerprint, 'fingerprint'));
  });

  ipcMain.handle(IPC.assetImagePreview, (_event, versionId: unknown, mode: unknown) =>
    previewAssetImage(asString(versionId, 'versionId'), asCharacterImageMode(mode)));

  ipcMain.handle(IPC.assetImageAdd, (_event, versionId: unknown): Promise<number> => {
    return addAssetImages(asString(versionId, 'versionId'));
  });

  ipcMain.handle(IPC.assetImageRemove, (_event, imageId: unknown): void => {
    removeAssetImage(asString(imageId, 'imageId'));
  });

  ipcMain.handle(IPC.assetImagePrimary, (_event, imageId: unknown): void => {
    setPrimaryAssetImage(asString(imageId, 'imageId'));
  });

  ipcMain.handle(IPC.assetPromptPrepare, (_event, versionId: unknown, allowDesignDetails: unknown) =>
    prepareAssetPromptDraft(asString(versionId, 'versionId'), allowDesignDetails === true));

  ipcMain.handle(IPC.assetPromptRegenerate, (_event, versionId: unknown): Promise<string> => {
    return regenerateAssetPrompt(asString(versionId, 'versionId'));
  });

  ipcMain.handle(IPC.assetSettingNote, (_event, assetId: unknown, text: unknown): void => {
    saveAssetSettingNote(asString(assetId, 'assetId'), asString(text, 'text'));
  });

  ipcMain.handle(IPC.assetBriefGenerate, async (_event, imageId: unknown): Promise<string> => {
    const result = await generateImageBrief(asString(imageId, 'imageId'));
    return result.brief;
  });

  ipcMain.handle(IPC.assetBriefSave, (_event, imageId: unknown, text: unknown): void => {
    saveImageBrief(asString(imageId, 'imageId'), asString(text, 'text'));
  });

  ipcMain.handle(IPC.assetExtract, (_event, episodeId: unknown, targets: unknown): Promise<ExtractionResult> => {
    const list =
      targets === undefined || targets === null
        ? []
        : Array.isArray(targets)
          ? targets.map((value, index) => asString(value, `targets[${index}]`))
          : (() => {
              throw new Error('targets 必须是数组');
            })();
    return extractAssets(asString(episodeId, 'episodeId'), list);
  });

  ipcMain.handle(IPC.assetExtractionPreview, (_event, episodeId: unknown) =>
    previewAssetExtraction(asString(episodeId, 'episodeId'), createAssetUsagePort()),
  );

  ipcMain.handle(IPC.assetExtractionApply, (_event, token: unknown, keepAssetIds: unknown) => {
    if (!Array.isArray(keepAssetIds)) throw new Error('keepAssetIds 必须是数组');
    return applyAssetExtraction(
      asString(token, 'token'),
      keepAssetIds.map((value, index) => asString(value, `keepAssetIds[${index}]`)),
      createAssetUsagePort(),
    );
  });

  ipcMain.handle(IPC.assetVersions, (_event, projectId: unknown) => {
    return listAssetVersions(asString(projectId, 'projectId'));
  });

  // ---------------- 「镜」 ----------------

  ipcMain.handle(IPC.shotsBoard, (_event, episodeId: unknown, durationTarget: unknown, setId: unknown) => {
    return getShotsBoard(
      asString(episodeId, 'episodeId'),
      durationTarget === null || durationTarget === undefined ? null : asNumber(durationTarget, 'durationTarget'),
      setId === null || setId === undefined || setId === '' ? null : asString(setId, 'setId'),
    );
  });

  // 同一档可以有多套分镜：切默认打开哪一套 / 删掉不要的那一套
  ipcMain.handle(IPC.segmentSetActivate, (_event, setId: unknown) => {
    setActiveSegmentSet(asString(setId, 'setId'));
    return true;
  });

  ipcMain.handle(IPC.segmentSetDelete, (_event, setId: unknown) => {
    deleteSegmentSet(asString(setId, 'setId'));
    return true;
  });

  ipcMain.handle(IPC.segmentDetail, (_event, segmentId: unknown) => {
    return getSegmentDetail(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.segmentCreate, (_event, episodeId: unknown, durationTarget: unknown) => {
    return createSegment(asString(episodeId, 'episodeId'), asNumber(durationTarget, 'durationTarget'));
  });

  ipcMain.handle(IPC.segmentSave, (_event, segmentId: unknown, input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('段落参数不合法');
    return saveSegment(asString(segmentId, 'segmentId'), input as SegmentSaveInput);
  });

  ipcMain.handle(IPC.segmentDelete, (_event, segmentId: unknown): void => {
    deleteSegment(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.shotAssetsSet, (_event, shotId: unknown, assets: unknown) => {
    if (!Array.isArray(assets)) throw new Error('资产列表不合法');
    return setShotAssets(asString(shotId, 'shotId'), assets as ShotAssetInput[]);
  });

  ipcMain.handle(IPC.shotsExport, async (_event, episodeId: unknown, durationTarget: unknown) => {
    const id = asString(episodeId, 'episodeId');
    const duration = asNumber(durationTarget, 'durationTarget');
    const board = getShotsBoard(id, duration);
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const safeTitle = board.episodeTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    const picked = await dialog.showSaveDialog(parent, {
      title: '导出分镜',
      defaultPath: `第${board.episodeSeq}集-${safeTitle}-${duration}秒版-分镜.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (picked.canceled || !picked.filePath) {
      return { filePath: null, segmentCount: board.segments.length, charCount: 0 };
    }
    const { text, segmentCount } = buildShotsMarkdown(id, duration);
    await writeFile(picked.filePath, text, 'utf8');
    return { filePath: picked.filePath, segmentCount, charCount: Array.from(text).length };
  });

  ipcMain.handle(IPC.splitPreparation, (_event, episodeId: unknown, durationTarget: unknown) => {
    return getSplitPreparation(asString(episodeId, 'episodeId'), asNumber(durationTarget, 'durationTarget'));
  });

  const splitStartInput = (input: unknown): StartSplitJobInput => {
    const payload = (input ?? {}) as Record<string, unknown>;
    const llm = payload.llm as Record<string, unknown> | null | undefined;
    if (payload.inheritPrevious != null && typeof payload.inheritPrevious !== 'boolean') throw new Error('前文承接选项不合法');
    return {
      llm: llm == null ? null : { providerId: asString(llm.providerId, 'llm.providerId'), model: asString(llm.model, 'llm.model') },
      inheritPrevious: payload.inheritPrevious as boolean | undefined,
      episodeId: asString(payload.episodeId, 'episodeId'),
      durationTarget: asNumber(payload.durationTarget, 'durationTarget'),
      count: payload.count == null ? null : asNumber(payload.count, 'count'),
      performanceMode: asPerformanceMode(payload.performanceMode), dialogueMode: asDialogueMode(payload.dialogueMode), combat: Boolean(payload.combat),
      extraPrompt: payload.extraPrompt == null ? null : asString(payload.extraPrompt, 'extraPrompt'),
      snapshotId: payload.snapshotId == null ? undefined : asString(payload.snapshotId, 'snapshotId'),
      facts: payload.facts as StartSplitJobInput['facts'],
      analyze: payload.analyze === true,
    };
  };
  ipcMain.handle(IPC.splitSnapshotPrepare, (event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    const sender = event.sender;
    return prepareSplitSnapshot({ ...splitStartInput(input), requestId: asString(payload.requestId, 'requestId') }, {
      onProgress: (progress) => { if (!sender.isDestroyed()) sender.send(IPC.splitSnapshotProgress, progress); },
    });
  });
  ipcMain.handle(IPC.splitSnapshotCancel, (_event, requestId: unknown) => cancelSplitSnapshot(asString(requestId, 'requestId')));
  ipcMain.handle(IPC.splitJobRetry, (_event, jobId: unknown, seq: unknown) => retrySplitJob(asString(jobId, 'jobId'), asNumber(seq, 'seq')));

  ipcMain.handle(IPC.splitSegment, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return splitSegment({
      snapshotId: payload.snapshotId == null ? undefined : asString(payload.snapshotId, 'snapshotId'),
      episodeId: asString(payload.episodeId, 'episodeId'),
      seq: asNumber(payload.seq, 'seq'),
      text: asString(payload.text, 'text'),
      durationTarget: asNumber(payload.durationTarget, 'durationTarget'),
      carryIn:
        payload.carryIn === null || payload.carryIn === undefined ? null : asString(payload.carryIn, 'carryIn'),
      performanceMode: asPerformanceMode(payload.performanceMode),
      dialogueMode: asDialogueMode(payload.dialogueMode),
      combat: Boolean(payload.combat),
      extraPrompt:
        payload.extraPrompt === null || payload.extraPrompt === undefined
          ? null
          : asString(payload.extraPrompt, 'extraPrompt'),
    });
  });

  ipcMain.handle(IPC.splitApply, async (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    if (!Array.isArray(payload.items)) throw new Error('段落列表不合法');
    if (payload.mode !== undefined && payload.mode !== 'new' && payload.mode !== 'replace') throw new Error('写入方式不合法');
    // 检查层在落库前跑一次；aliasAssignments / check 只由主进程生成，不接收渲染层传值
    return applySplitChecked({
      snapshotId: payload.snapshotId == null ? undefined : asString(payload.snapshotId, 'snapshotId'),
      mode: payload.mode as 'new' | 'replace' | undefined,
      setId: payload.setId == null ? null : asString(payload.setId, 'setId'),
      label: payload.label == null ? null : asString(payload.label, 'label'),
      allowPartial: payload.allowPartial === true,
      episodeId: asString(payload.episodeId, 'episodeId'),
      durationTarget: asNumber(payload.durationTarget, 'durationTarget'),
      items: payload.items as SplitItemInput[],
    });
  });

  // ---------------- 任务：后台生成 ----------------

  ipcMain.handle(IPC.tasksList, () => listTasks());

  ipcMain.handle(IPC.llmStreams, () => listLlmStreams());

  ipcMain.handle(IPC.taskCancel, (_event, jobId: unknown) => {
    cancelTask(asString(jobId, 'jobId'));
  });
  ipcMain.handle(IPC.taskVideoRecover, (_event, jobId: unknown) => recoverVideoJob(asString(jobId, 'jobId')));

  ipcMain.handle(IPC.splitJobStart, (_event, input: unknown) => startSplitJob(splitStartInput(input)));

  ipcMain.handle(IPC.splitJobGet, (_event, jobId: unknown) => {
    return getSplitJob(asString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC.splitJobRun, (_event, jobId: unknown) => getSplitJobRun(asString(jobId, 'jobId')));

  ipcMain.handle(IPC.splitJobApplied, (_event, jobId: unknown) => {
    markSplitJobApplied(asString(jobId, 'jobId'));
  });

  // ---------------- 「文」：剧本稿 ----------------

  ipcMain.handle(IPC.screenplayGet, (_event, episodeId: unknown) => {
    return getScreenplay(asString(episodeId, 'episodeId'));
  });

  ipcMain.handle(IPC.screenplaySave, (_event, episodeId: unknown, text: unknown) => {
    return saveScreenplay(asString(episodeId, 'episodeId'), asString(text, 'text'));
  });

  // 一集同时只允许一次转换：重复点「转成剧本」不会并行烧两份 token
  const screenplayJobs = new Map<string, AbortController>();

  ipcMain.handle(IPC.screenplayConvert, async (event, episodeId: unknown, overwrite: unknown) => {
    if (typeof overwrite !== 'boolean') throw new Error('覆盖参数不合法');
    const id = asString(episodeId, 'episodeId');
    if (screenplayJobs.has(id)) throw new Error('这一集正在转换中，等它结束或先取消');

    const controller = new AbortController();
    screenplayJobs.set(id, controller);
    const sender = event.sender;
    try {
      return await convertScreenplay(id, overwrite, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!sender.isDestroyed()) {
            sender.send(IPC.screenplayProgress, { episodeId: id, ...progress });
          }
        },
      });
    } finally {
      screenplayJobs.delete(id);
    }
  });

  ipcMain.handle(IPC.screenplayCancel, (_event, episodeId: unknown) => {
    screenplayJobs.get(asString(episodeId, 'episodeId'))?.abort();
  });

  // ---------------- 画：段落视频 ----------------

  ipcMain.handle(IPC.canvasBoard, (_event, episodeId: unknown, durationTarget: unknown, setId: unknown) => {
    return getCanvasBoard(
      asString(episodeId, 'episodeId'),
      durationTarget === null || durationTarget === undefined ? null : asNumber(durationTarget, 'durationTarget'),
      setId === null || setId === undefined || setId === '' ? null : asString(setId, 'setId'),
    );
  });

  ipcMain.handle(IPC.canvasGenerate, async (event, segmentId: unknown, selectedImageIds: unknown) => {
    const id = asString(segmentId, 'segmentId');
    const selected = selectedImageIds === undefined || selectedImageIds === null
      ? undefined
      : Array.isArray(selectedImageIds)
        ? selectedImageIds.map((value, index) => asString(value, `selectedImageIds[${index}]`))
        : (() => { throw new Error('selectedImageIds 必须是数组'); })();
    const sender = event.sender;
    return generateSegmentVideo(id, {
      selectedImageIds: selected,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) sender.send(IPC.canvasProgress, progress);
      },
    });
  });

  ipcMain.handle(IPC.canvasPrompt, (_event, segmentId: unknown, selectedImageIds: unknown) => {
    const selected = selectedImageIds === undefined || selectedImageIds === null
      ? undefined
      : Array.isArray(selectedImageIds)
        ? selectedImageIds.map((value, index) => asString(value, `selectedImageIds[${index}]`))
        : (() => { throw new Error('selectedImageIds 必须是数组'); })();
    return previewSegmentPrompt(asString(segmentId, 'segmentId'), selected);
  });

  ipcMain.handle(IPC.canvasReferences, (_event, segmentId: unknown) => {
    return previewSegmentReferences(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.canvasReferencesSave, (_event, segmentId: unknown, selectedImageIds: unknown) => {
    if (!Array.isArray(selectedImageIds) || selectedImageIds.some((id) => typeof id !== 'string')) {
      throw new Error('参考图选择不合法');
    }
    return saveSegmentReferenceSelection(asString(segmentId, 'segmentId'), selectedImageIds);
  });

  ipcMain.handle(
    IPC.canvasReferenceSkip,
    (_event, segmentId: unknown, assetVersionId: unknown, skipped: unknown) => {
      if (typeof skipped !== 'boolean') throw new Error('skipped 必须是布尔值');
      return setSegmentReferenceSkip(
        asString(segmentId, 'segmentId'),
        asString(assetVersionId, 'assetVersionId'),
        skipped,
      );
    },
  );

  ipcMain.handle(IPC.canvasCancel, (_event, segmentId: unknown) => {
    cancelSegmentVideo(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.canvasSelectOutput, (_event, outputId: unknown) => {
    return selectCanvasOutput(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.canvasOutputWorkflow, (_event, outputId: unknown) => {
    return readOutputWorkflow(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.canvasDeleteOutput, (_event, outputId: unknown) => {
    return deleteCanvasOutput(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.creationCanvasGet, (_event, projectId: unknown) => getCreationCanvas(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.creationCanvasAssets, (_event, projectId: unknown) => listCreationCanvasAssets(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.creationCanvasSegments, (_event, projectId: unknown) => listCreationCanvasSegments(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.creationCanvasSave, (_event, input: unknown) => saveCreationCanvas(input as CreationCanvasDocument));
  ipcMain.handle(IPC.creationCanvasAddImages, async (_event, projectId: unknown, canvasId: unknown) => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const picked = await dialog.showOpenDialog(parent, {
      title: '添加图片素材',
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (picked.canceled || !picked.filePaths.length) return getCreationCanvas(asString(projectId, 'projectId'));
    return addCreationCanvasImagesFromDialog(asString(projectId, 'projectId'), asString(canvasId, 'canvasId'), picked.filePaths);
  });
  ipcMain.handle(IPC.creationCanvasRun, async (event, projectId: unknown, canvasId: unknown, nodeId: unknown, acknowledge: unknown) => {
    if (typeof acknowledge !== 'boolean') throw new Error('参考图能力确认不合法');
    const sender = event.sender;
    return runCreationCanvasNode(asString(projectId, 'projectId'), asString(canvasId, 'canvasId'), asString(nodeId, 'nodeId'), acknowledge, (progress) => {
      if (!sender.isDestroyed()) sender.send(IPC.creationCanvasRunProgress, progress);
    });
  });
  ipcMain.handle(IPC.creationCanvasRunCancel, (_event, jobId: unknown) => cancelCreationCanvasRun(asString(jobId, 'jobId')));
  ipcMain.handle(IPC.creationCanvasSaveImage, async (_event, projectId: unknown, canvasId: unknown, nodeId: unknown, runId: unknown, versionId: unknown) => {
    await saveCreationCanvasImage(asString(projectId, 'projectId'), asString(canvasId, 'canvasId'), asString(nodeId, 'nodeId'), asString(runId, 'runId'), asString(versionId, 'versionId'));
  });
  ipcMain.handle(IPC.creationCanvasSaveVideo, async (_event, projectId: unknown, canvasId: unknown, nodeId: unknown, runId: unknown, segmentId: unknown) => {
    await saveCreationCanvasVideo(asString(projectId, 'projectId'), asString(canvasId, 'canvasId'), asString(nodeId, 'nodeId'), asString(runId, 'runId'), asString(segmentId, 'segmentId'));
  });

  // ---------------- 配置中心 ----------------

  ipcMain.handle(IPC.configGet, () => getConfigView());

  // 更新：主动操作都返回最新状态，主进程也会在状态变化时推送
  ipcMain.handle(IPC.updateState, () => updateState());
  ipcMain.handle(IPC.updateCheck, () => checkForUpdate());
  ipcMain.handle(IPC.updateDownload, () => downloadUpdate());
  ipcMain.handle(IPC.updateInstall, () => quitAndInstall());
  ipcMain.handle(IPC.updateSaveSettings, async (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    saveUpdateSettings({
      mode: (payload.mode === 'lan' || payload.mode === 'github' ? payload.mode : 'off') as UpdateMode,
      autoDownload: payload.autoDownload === true,
      lanRole: payload.lanRole === 'client' ? 'client' : 'server',
      lanPort: Number(payload.lanPort),
      lanDir: typeof payload.lanDir === 'string' && payload.lanDir ? payload.lanDir : null,
      lanOn: payload.lanOn === true,
      lanUrl: typeof payload.lanUrl === 'string' ? payload.lanUrl : '',
      githubOwner: typeof payload.githubOwner === 'string' ? payload.githubOwner : '',
      githubRepo: typeof payload.githubRepo === 'string' ? payload.githubRepo : '',
    });
    // 存完立刻生效：切线路要起停服务，界面拿返回值直接 setState，
    // 所以这里必须是「更新状态」而不是配置对象。
    return reloadUpdater();
  });

  ipcMain.handle(IPC.updateTestSource, (_event, url: unknown) => {
    return testUpdateSource(asString(url, 'url'));
  });

  ipcMain.handle(IPC.updateMakeLatest, () => makeLatestYml());

  ipcMain.handle(IPC.updateCache, () => updaterCache());

  ipcMain.handle(IPC.updateCacheClear, () => {
    const current = updateState();
    if (current.phase === 'downloading') throw new Error('正在下载，等它下完再清');
    return clearUpdaterCache();
  });

  // 重置本机数据：确认词必须原样对上，删完再重启。
  ipcMain.handle(IPC.appReset, async (_event, confirm: unknown): Promise<{ removed: number }> => {
    if (asString(confirm, 'confirm').trim() !== RESET_WORD) {
      throw new Error('确认词不正确，没有删除任何数据');
    }
    const report = await resetAppData();
    if (report.failed.length) {
      const labels = [...new Set(report.failed.map((item) => item.label))].join('、');
      throw new Error(`有 ${report.failed.length} 项没能删除：${labels}。关闭占用这些文件的程序后重试`);
    }
    // 删完立刻重启：库已经关了，界面再拉数据只会刷出一片「数据库尚未打开」。
    // 成功时不需要把结果回给界面——窗口马上就没了。
    relaunchApp();
    return { removed: report.removed.length };
  });

  ipcMain.handle(IPC.backupExport, async (): Promise<BackupExportResult | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const picked = await dialog.showSaveDialog(parent, {
      title: '导出软件数据',
      defaultPath: path.join(app.getPath('documents'), `starmix-backup-${stamp}.starmix`),
      filters: [{ name: 'Starmix 备份', extensions: ['starmix'] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const filePath = picked.filePath.toLowerCase().endsWith('.starmix')
      ? picked.filePath
      : `${picked.filePath}.starmix`;
    const summary = await exportBackup(filePath);
    return { filePath, summary };
  });

  ipcMain.handle(IPC.backupPick, async (): Promise<BackupPickResult | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const picked = await dialog.showOpenDialog(parent, {
      title: '选择 Starmix 备份',
      filters: [{ name: 'Starmix 备份', extensions: ['starmix'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const filePath = picked.filePaths[0];
    return { filePath, summary: inspectBackup(filePath) };
  });

  // 导入覆盖本机全部数据：先校验确认词，再恢复并重启。
  ipcMain.handle(
    IPC.backupImport,
    async (_event, filePath: unknown, confirm: unknown): Promise<{ restored: true }> => {
      if (asString(confirm, 'confirm').trim() !== BACKUP_RESTORE_WORD) {
        throw new Error('确认词不正确，没有导入任何数据');
      }
      const file = asString(filePath, 'filePath');
      if (!path.isAbsolute(file)) throw new Error('备份路径不合法');
      await restoreBackup(file);
      return { restored: true };
    },
  );

  ipcMain.handle(IPC.updatePickDir, async (): Promise<string | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(parent, {
      title: '选择发布目录（放 latest.yml 与安装包）',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC.configSaveProvider, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return saveProvider({
      id: typeof payload.id === 'string' && payload.id ? payload.id : undefined,
      kind: asProviderKind(payload.kind),
      name: asString(payload.name, 'name'),
      baseUrl: asString(payload.baseUrl, 'baseUrl'),
      model: asString(payload.model, 'model'),
      params:
        payload.params && typeof payload.params === 'object'
          ? (payload.params as ProviderInput['params'])
          : undefined,
      apiKey: payload.apiKey === undefined ? undefined : asString(payload.apiKey, 'apiKey'),
    });
  });

  ipcMain.handle(IPC.configDeleteProvider, (_event, providerId: unknown) => {
    return deleteProvider(asString(providerId, 'providerId'));
  });

  ipcMain.handle(IPC.configTestProvider, (_event, providerId: unknown) => {
    return testProvider(asString(providerId, 'providerId'));
  });

  ipcMain.handle(IPC.configSetBinding, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return setBinding({
      task: asTask(payload.task),
      providerId:
        payload.providerId === null || payload.providerId === undefined
          ? null
          : asString(payload.providerId, 'providerId'),
      model: payload.model === null || payload.model === undefined ? null : asString(payload.model, 'model'),
      temperature:
        payload.temperature === null || payload.temperature === undefined
          ? null
          : asNumber(payload.temperature, 'temperature'),
    });
  });

  ipcMain.handle(IPC.configSetVideoProvider, (_event, providerId: unknown) => {
    return setVideoProvider(
      providerId === null || providerId === undefined ? null : asString(providerId, 'providerId'),
    );
  });

  ipcMain.handle(IPC.comfyWorkflowsList, (): ComfyWorkflowView[] => {
    return comfyWorkflowViews();
  });

  ipcMain.handle(IPC.comfyWorkflowsImport, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return importComfyWorkflowFile({
      filePath: asString(payload.filePath, 'filePath'),
      id: asString(payload.id, 'id'),
      providerId: payload.providerId == null ? null : asString(payload.providerId, 'providerId'),
      sshHost:
        payload.sshHost === null || payload.sshHost === undefined
          ? null
          : asString(payload.sshHost, 'sshHost'),
    });
  });

  ipcMain.handle(IPC.comfyWorkflowsDelete, (_event, id: unknown): ComfyWorkflowView[] => {
    return removeComfyWorkflow(asString(id, 'id'));
  });

  ipcMain.handle(IPC.comfyWorkflowsPickFile, async (): Promise<{ fileName: string; filePath: string } | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(parent, {
      title: '选择 ComfyUI 工作流文件',
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    return { fileName: path.basename(filePath), filePath };
  });

  ipcMain.handle(IPC.comfyWorkflowDetail, (_event, id: unknown): Promise<ComfyWorkflowDetail> => {
    return comfyWorkflowDetail(asString(id, 'id'));
  });

  ipcMain.handle(IPC.comfySlotBindingsSave, (_event, input: unknown): void => {
    const payload = (input ?? {}) as Record<string, unknown>;
    const raw = (payload.bindings ?? {}) as Record<string, unknown>;
    const bindings: Record<string, { nodeId: string; field: string }> = {};
    for (const [kind, value] of Object.entries(raw)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as { nodeId?: unknown; field?: unknown };
      if (typeof entry.nodeId !== 'string' || typeof entry.field !== 'string') continue;
      bindings[kind] = { nodeId: entry.nodeId, field: entry.field };
    }
    writeComfySlotBindings(asString(payload.id, 'id'), bindings);
  });

  ipcMain.handle(IPC.comfySlotBindingsClear, (_event, id: unknown): void => {
    resetComfySlotBindings(asString(id, 'id'));
  });

  // 改参数：存完直接把新的详情还回去，界面不用再请求一次
  ipcMain.handle(
    IPC.comfyParamSave,
    (_event, input: unknown): Promise<ComfyWorkflowDetail> => {
      const payload = (input ?? {}) as Record<string, unknown>;
      const id = asString(payload.id, 'id');
      writeComfyParam(id, {
        nodeId: asString(payload.nodeId, 'nodeId'),
        field: asString(payload.field, 'field'),
        value: payload.value,
      });
      return comfyWorkflowDetail(id);
    },
  );

  ipcMain.handle(
    IPC.comfyParamReset,
    (_event, input: unknown): Promise<ComfyWorkflowDetail> => {
      const payload = (input ?? {}) as Record<string, unknown>;
      const id = asString(payload.id, 'id');
      resetComfyParam(id, {
        nodeId: asString(payload.nodeId, 'nodeId'),
        field: asString(payload.field, 'field'),
      });
      return comfyWorkflowDetail(id);
    },
  );

  ipcMain.handle(
    IPC.comfyParamsResetAll,
    (_event, id: unknown): Promise<ComfyWorkflowDetail> => {
      const workflowId = asString(id, 'id');
      resetAllComfyParams(workflowId);
      return comfyWorkflowDetail(workflowId);
    },
  );

  ipcMain.handle(IPC.configReveal, (_event, target: unknown): void => {
    const resolved = asRevealTarget(target);
    const paths: Record<RevealTarget, string> = {
      skills: skillsOverrideDir(),
      config: userDataRoot(),
      data: path.dirname(resolveDatabasePath()),
      media: mediaRoot(),
      // 程序目录：安装版是安装目录，开发态是项目根（__dirname 指到 out/main）
      app: app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath(),
      cache: updaterCache().dir,
    };
    const targetPath = paths[resolved];
    void shell.openPath(existsSync(targetPath) ? targetPath : userDataRoot());
  });

  ipcMain.handle(IPC.skillsList, () => listSkills());

  ipcMain.handle(IPC.skillsRead, (_event, id: unknown) => readSkill(asString(id, 'id')));

  ipcMain.handle(IPC.skillsSave, (_event, id: unknown, file: unknown, text: unknown) => {
    return saveSkillFile(asString(id, 'id'), asString(file, 'file'), asString(text, 'text'));
  });

  ipcMain.handle(IPC.skillsReset, (_event, id: unknown, file: unknown) => {
    return resetSkillFile(asString(id, 'id'), asString(file, 'file'));
  });

  // 切换槽位生效的技能：返回刷新后的清单，界面不用再拉一次
  ipcMain.handle(IPC.skillsActivate, (_event, task: unknown, id: unknown) => {
    activateSkill(asString(task, 'task'), asString(id, 'id'));
    return listSkills();
  });

  // 流式模型输出：不管任务从哪一页发起，都广播给所有窗口的监控按钮。
  onLlmStreamEvent((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC.llmStreamEvent, event);
    }
  });
}
