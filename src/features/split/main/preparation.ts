// 准备页的只读信息：剧本统计与写入目标，不预先划分生成段落。
import type { SplitPreparation } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { pickSet, segmentSetsOf } from '../../canvas/main/shots';
import { readSplitSource } from './split-source';

export function getSplitPreparation(episodeId: string, durationTarget: number): SplitPreparation {
  const { episode, stats } = readSplitSource(episodeId, durationTarget);
  const counts = getDatabase().prepare(
    `SELECT (SELECT COUNT(*) FROM segments s
               JOIN segment_sets st ON st.id = s.set_id
              WHERE st.episode_id = ? AND st.duration_target = ? AND st.is_active = 1) AS segments,
            (SELECT COUNT(*) FROM segment_sets
              WHERE episode_id = ? AND duration_target = ?) AS sets,
            (SELECT COUNT(*) FROM outputs o
               JOIN segments s ON s.id = o.segment_id
               JOIN segment_sets st ON st.id = s.set_id
              WHERE st.episode_id = ? AND st.duration_target = ? AND o.kind = 'video') AS videos`,
  ).get(episodeId, durationTarget, episodeId, durationTarget, episodeId, durationTarget) as {
    segments: number; sets: number; videos: number;
  };
  const activeSet = pickSet(null, segmentSetsOf(episodeId, durationTarget));
  return {
    episodeId: episode.id, episodeSeq: episode.seq, episodeTitle: episode.title,
    durationTarget, screenplay: stats,
    existingSegments: counts.segments, existingVideos: counts.videos, existingSets: counts.sets,
    activeSetId: activeSet?.id ?? null, activeSetLabel: activeSet?.label ?? null,
  };
}
