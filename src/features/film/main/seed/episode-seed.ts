import type {
  CanvasSeed,
  CanvasSeedAsset,
  CanvasSeedSegment,
} from '../../../../platform/contract';
import { toMediaUrl } from '../../../../platform/core/media-paths';
import { getDatabase } from '../../../../platform/core/db';
import { chooseReferenceRows } from '../prompt/video-references.mjs';
import { assetGridPosition, segmentPosition } from './seed-layout.mjs';
import { getCanvasBoard, loadSegment } from '../store/board';
import {
  referencePreviewOf,
  referenceRowsOf,
  selectedReferenceRowsOf,
  type ReferenceRow,
} from '../store/references';
import { segmentPromptOf } from '../generate/video';

/** 确认过的候选图文件丢了：退回主图优先的默认选择，不让整份清单失败 */
function seedReferenceRows(segmentId: string): ReferenceRow[] {
  try {
    return selectedReferenceRowsOf(segmentId).filter((row) => row.available);
  } catch {
    return chooseReferenceRows(referenceRowsOf(segmentId).filter((row) => row.available)) as unknown as ReferenceRow[];
  }
}

/**
 * 分镜铺入画布的清单：一段一个视频节点，资产按图去重后全片共用。
 * 提示词与「画」页生成同一份拼装，资产顺序就是提示词里图号的顺序。
 * 不校验拆镜快照：分镜过时只是提示词取材旧，不该拦住铺画布。
 */
export function buildEpisodeCanvasSeed(input: {
  episodeId: string;
  durationTarget: number;
  setId: string | null;
}): CanvasSeed {
  const board = getCanvasBoard(input.episodeId, input.durationTarget, input.setId);
  const episode = getDatabase()
    .prepare('SELECT seq, title FROM episodes WHERE id = ?')
    .get(input.episodeId) as { seq: number; title: string } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const assets = new Map<string, CanvasSeedAsset>();
  const missing = new Set<string>();
  const segments: CanvasSeedSegment[] = [];

  for (const view of board.segments) {
    const segment = loadSegment(view.id);
    if (!segment) continue;
    for (const item of referencePreviewOf(view.id).missingVersions) {
      missing.add(item.versionLabel ? `${item.assetName} · ${item.versionLabel}` : item.assetName);
    }

    const rows = seedReferenceRows(view.id);
    const assetKeys: string[] = [];
    for (const row of rows) {
      if (!assetKeys.includes(row.id)) assetKeys.push(row.id);
      if (assets.has(row.id)) continue;
      const position = assetGridPosition(assets.size);
      assets.set(row.id, {
        key: row.id,
        name: row.versionLabel ? `${row.assetName} · ${row.versionLabel}` : row.assetName,
        imageUrl: toMediaUrl(row.filePath),
        filePath: row.filePath,
        assetId: row.assetId,
        versionId: row.assetVersionId,
        x: position.x,
        y: position.y,
      });
    }

    const position = segmentPosition(view.seq);
    segments.push({
      segmentId: view.id,
      seq: view.seq,
      title: view.title,
      durationSeconds: view.durationTarget,
      prompt: segmentPromptOf(segment, rows).prompt,
      assetKeys,
      x: position.x,
      y: position.y,
    });
  }

  const setName = board.segmentSets.find((item) => item.id === board.activeSetId)?.label || '分镜';
  return {
    episodeId: input.episodeId,
    setId: board.activeSetId,
    name: `第 ${episode.seq} 集 · ${board.durationTarget} 秒 · ${setName}`,
    aspectRatio: board.aspectRatio,
    segments,
    assets: [...assets.values()],
    missingAssetNames: [...missing],
  };
}
