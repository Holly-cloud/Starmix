import { BrowserWindow, dialog, ipcMain } from 'electron';
import { writeFile } from 'node:fs/promises';
import type {
  SegmentSaveInput,
  ShotAssetInput,
  SplitEngineId,
  SplitExtensionSelection,
  SplitItemInput,
  StartSplitJobInput,
} from '../../../platform/contract';
import { IPC } from '../../../platform/contract';
import { getSplitSettings, saveSplitEngine } from '../../../platform/config/config';
import type { DialogueMode, PerformanceMode } from '../contract';
import { isDialogueMode, isPerformanceMode } from '../contract';
import { applySplitChecked } from './check/split-check';
import {
  cancelSplitSnapshot,
  prepareSplitSnapshot,
} from './plan/split-plan';
import {
  getSplitJob,
  getSplitJobRun,
  markSplitJobApplied,
  regenerateSetSegment,
  retrySplitJob,
  startSplitJob,
} from './generate/split-job';
import { splitSegment } from './generate/generate';
import { getSplitEngineState, getSplitPreparation } from './plan/preparation';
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
} from './store/shots';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} 必须是数字`);
  return value;
};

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

const asSplitEngine = (value: unknown): SplitEngineId => {
  if (value === 'classic' || value === 'novel') return value;
  throw new Error('拆镜引擎不合法');
};

const asExtensionSelection = (value: unknown): SplitExtensionSelection | undefined => {
  if (value === undefined || value === null) return undefined;
  const payload = value as { genre?: unknown; modules?: unknown };
  if (payload.genre != null && typeof payload.genre !== 'string') throw new Error('题材选择不合法');
  if (payload.modules != null && (!Array.isArray(payload.modules) || payload.modules.some((item) => typeof item !== 'string'))) {
    throw new Error('表现模块选择不合法');
  }
  return {
    genre: typeof payload.genre === 'string' ? payload.genre : null,
    modules: Array.isArray(payload.modules) ? payload.modules.map(String) : [],
  };
};

export function registerStoryboardIpc(): void {
  ipcMain.handle(IPC.assetVersions, (_event, projectId: unknown) => {
    return listAssetVersions(asString(projectId, 'projectId'));
  });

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

  ipcMain.handle(IPC.splitSettingsGet, () => getSplitSettings());
  ipcMain.handle(IPC.splitSettingsSet, (_event, engine: unknown) => saveSplitEngine(asSplitEngine(engine)));
  ipcMain.handle(IPC.splitSourceState, (_event, episodeId: unknown, engine: unknown) => {
    return getSplitEngineState(asString(episodeId, 'episodeId'), asSplitEngine(engine));
  });

  ipcMain.handle(IPC.splitPreparation, (_event, episodeId: unknown, durationTarget: unknown, engine: unknown) => {
    return getSplitPreparation(
      asString(episodeId, 'episodeId'),
      asNumber(durationTarget, 'durationTarget'),
      engine == null ? undefined : asSplitEngine(engine),
    );
  });

  const splitStartInput = (input: unknown): StartSplitJobInput => {
    const payload = (input ?? {}) as Record<string, unknown>;
    const llm = payload.llm as Record<string, unknown> | null | undefined;
    if (payload.inheritPrevious != null && typeof payload.inheritPrevious !== 'boolean') throw new Error('前文承接选项不合法');
    return {
      llm: llm == null ? null : { providerId: asString(llm.providerId, 'llm.providerId'), model: asString(llm.model, 'llm.model') },
      inheritPrevious: payload.inheritPrevious as boolean | undefined,
      episodeId: asString(payload.episodeId, 'episodeId'),
      engine: payload.engine == null ? undefined : asSplitEngine(payload.engine),
      extensions: asExtensionSelection(payload.extensions),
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
  ipcMain.handle(IPC.splitRegenerateSet, (_event, setId: unknown, sourceIndex: unknown) =>
    regenerateSetSegment(asString(setId, 'setId'), asNumber(sourceIndex, 'sourceIndex')),
  );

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

  ipcMain.handle(IPC.splitJobStart, (_event, input: unknown) => startSplitJob(splitStartInput(input)));

  ipcMain.handle(IPC.splitJobGet, (_event, jobId: unknown) => {
    return getSplitJob(asString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC.splitJobRun, (_event, jobId: unknown) => getSplitJobRun(asString(jobId, 'jobId')));

  ipcMain.handle(IPC.splitJobApplied, (_event, jobId: unknown) => {
    markSplitJobApplied(asString(jobId, 'jobId'));
  });
}
