// 准备页的只读信息：来源统计、技能与专项资料清单；不预先划分生成段落。
import type { SplitEngineId, SplitEngineState, SplitPreparation } from '../../../../platform/contract';
import { getDatabase } from '../../../../platform/core/db';
import { skillForTask } from '../../../../platform/render/skills';
import { publicExtensions } from '../../../../platform/render/skill-extensions.mjs';
import { getSplitEngine } from './engines.mjs';
import { readSplitSource } from '../source/split-source';
import { pickSet, segmentSetsOf } from '../store/shots';

export function getSplitPreparation(
  episodeId: string,
  durationTarget: number,
  engineId: SplitEngineId = 'classic',
): SplitPreparation {
  const engine = getSplitEngine(engineId);
  const { episode, stats } = readSplitSource(episodeId, durationTarget, engineId);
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
  const skill = skillForTask(engine.skillTask);
  return {
    episodeId: episode.id, episodeSeq: episode.seq, episodeTitle: episode.title,
    durationTarget, aspectRatio: episode.aspect_ratio, engine: engine.id, source: engine.sourceKind,
    sourceStats: stats,
    skillLabel: skill.manifest.label,
    provides: skill.manifest.provides ?? [],
    extensions: publicExtensions(skill.extensions ?? []),
    existingSegments: counts.segments, existingVideos: counts.videos, existingSets: counts.sets,
    activeSetId: activeSet?.id ?? null, activeSetLabel: activeSet?.label ?? null,
  };
}

/** 分镜页的门槛：只看来源是否可用，不读准备页的段数统计 */
export function getSplitEngineState(episodeId: string, engineId: SplitEngineId): SplitEngineState {
  const engine = getSplitEngine(engineId);
  const base = {
    engine: engine.id,
    label: engine.label,
    sourceKind: engine.sourceKind,
    targets: [...engine.targets],
  };
  try {
    readSplitSource(episodeId, engine.targets[0], engine.id);
    return { ...base, ready: true, reason: null };
  } catch (cause) {
    return { ...base, ready: false, reason: cause instanceof Error ? cause.message : String(cause) };
  }
}
