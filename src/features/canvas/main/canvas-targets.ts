import type { CreationCanvasTarget, CreationCanvasTargetList } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';

type EpisodeRow = { id: string; seq: number; title: string };
type SetRow = {
  id: string;
  episode_id: string;
  label: string;
  duration_target: number;
};

/**
 * 分镜画布的目标清单：只列宿主侧的集与分镜套。
 *
 * 首页不再按落点建卡片，这份清单只用来给已有画布刷新标题——
 * 集套改名或进度变化后，首页卡片跟着变；画布文档本身由画布侧列出。
 * 没有分镜套的集还铺不出画布，不占位置。
 */
export function listStoryboardCanvasTargets(): CreationCanvasTargetList {
  const db = getDatabase();
  const episodes = db.prepare('SELECT id, seq, title FROM episodes ORDER BY seq, id').all() as EpisodeRow[];
  const sets = db.prepare(
    'SELECT id, episode_id, label, duration_target FROM segment_sets ORDER BY episode_id, duration_target, seq, id',
  ).all() as SetRow[];

  const byEpisode = new Map<string, SetRow[]>();
  for (const row of sets) {
    byEpisode.set(row.episode_id, [...(byEpisode.get(row.episode_id) ?? []), row]);
  }

  const targets: CreationCanvasTarget[] = [];
  for (const episode of episodes) {
    for (const set of byEpisode.get(episode.id) ?? []) {
      targets.push({
        episodeId: episode.id,
        episodeSeq: episode.seq,
        episodeTitle: episode.title,
        setId: set.id,
        setLabel: set.label,
        durationTarget: set.duration_target,
      });
    }
  }

  return { targets };
}
