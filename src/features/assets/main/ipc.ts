import { BrowserWindow, ipcMain } from 'electron';
import type { AssetType, ExtractionResult, SplitEngineId } from '../../../platform/contract';
import { IPC } from '../../../platform/contract';
import { onAssetImagesChanged } from '../../../platform/core/asset-image-events';
import type { AssetUsagePort } from '../contract';
import {
  extractAssets,
  filterMissingAssets,
  generateAssetImage,
  generateImageBrief,
  getAssetDetail,
  previewAssetExtraction,
  previewAssetImage,
  prepareAssetPromptDraft,
  regenerateAssetPrompt,
  updateAssetVersion,
} from './facade';
import {
  addAssetAlias,
  addAssetImages,
  applyAssetExtraction,
  createAsset,
  createAssetVersion,
  deleteAsset,
  deleteAssetVersion,
  getAssetSourceState,
  listAssets,
  removeAssetAlias,
  removeAssetImage,
  renameAsset,
  saveAssetSettingNote,
  saveImageBrief,
  setActiveAssetVersion,
  setPrimaryAssetImage,
} from '../extract';
import { confirmAssetImageStyle, getProjectAssetStyle, updateProjectAssetStyle } from '../generate';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asAssetType = (value: unknown): AssetType => {
  if (value === 'character' || value === 'prop' || value === 'scene') return value;
  throw new Error('资产类型不合法');
};

const asAssetImageMode = (value: unknown): 'sheet' | 'portrait' | 'group' | 'four-view' =>
  value === 'portrait' || value === 'group' || value === 'four-view' ? value : 'sheet';

const asSplitEngine = (value: unknown): SplitEngineId => {
  if (value === 'classic' || value === 'novel') return value;
  throw new Error('拆镜引擎不合法');
};

/** 跨域所需的两个函数由组合根注入，资产域不反向 import 分镜域。 */
export interface AssetsIpcDeps {
  usage: AssetUsagePort;
  missingNames: (episodeId: string) => string[];
}

export function registerAssetsIpc(deps: AssetsIpcDeps): void {
  // 资产图片写入在资产域完成，画布窗口只认这条广播来刷新换图清单与数量。
  onAssetImagesChanged((assetId) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC.creationCanvasAssetImagesChanged, assetId);
    }
  });

  ipcMain.handle(IPC.projectAssetStyle, (_event, projectId: unknown) =>
    getProjectAssetStyle(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.projectAssetStyleUpdate, (_event, projectId: unknown, profile: unknown, hash: unknown) =>
    updateProjectAssetStyle(asString(projectId, 'projectId'), profile, typeof hash === 'string' ? hash : asString(hash, 'hash')));
  ipcMain.handle(IPC.assetImageStyleConfirm, (_event, imageId: unknown, hash: unknown) =>
    confirmAssetImageStyle(asString(imageId, 'imageId'), asString(hash, 'hash')));

  ipcMain.handle(IPC.assetsList, (_event, projectId: unknown) => listAssets(asString(projectId, 'projectId')));

  ipcMain.handle(IPC.assetsMissing, (_event, episodeId: unknown) => {
    const id = asString(episodeId, 'episodeId');
    return filterMissingAssets(id, deps.missingNames(id));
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
    return generateAssetImage(asString(versionId, 'versionId'), asAssetImageMode(mode), asString(fingerprint, 'fingerprint'));
  });

  ipcMain.handle(IPC.assetImagePreview, (_event, versionId: unknown, mode: unknown) =>
    previewAssetImage(asString(versionId, 'versionId'), asAssetImageMode(mode)));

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

  ipcMain.handle(IPC.assetExtract, (_event, episodeId: unknown, targets: unknown, engine: unknown): Promise<ExtractionResult> => {
    const list =
      targets === undefined || targets === null
        ? []
        : Array.isArray(targets)
          ? targets.map((value, index) => asString(value, `targets[${index}]`))
          : (() => {
              throw new Error('targets 必须是数组');
            })();
    return extractAssets(
      asString(episodeId, 'episodeId'),
      list,
      engine === undefined || engine === null ? 'classic' : asSplitEngine(engine),
    );
  });

  ipcMain.handle(IPC.assetExtractionPreview, (_event, episodeId: unknown, engine: unknown) =>
    previewAssetExtraction(
      asString(episodeId, 'episodeId'),
      deps.usage,
      engine === undefined || engine === null ? 'classic' : asSplitEngine(engine),
    ),
  );

  ipcMain.handle(IPC.assetSourceState, (_event, episodeId: unknown, engine: unknown) =>
    getAssetSourceState(asString(episodeId, 'episodeId'), asSplitEngine(engine)),
  );

  ipcMain.handle(IPC.assetExtractionApply, (_event, token: unknown, keepAssetIds: unknown) => {
    if (!Array.isArray(keepAssetIds)) throw new Error('keepAssetIds 必须是数组');
    return applyAssetExtraction(
      asString(token, 'token'),
      keepAssetIds.map((value, index) => asString(value, `keepAssetIds[${index}]`)),
      deps.usage,
    );
  });
}
