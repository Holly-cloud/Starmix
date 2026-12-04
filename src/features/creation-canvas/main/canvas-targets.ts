import type { CreationCanvasTarget, CreationCanvasTargetList } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';

type ProjectRow = { id: string; name: string };
type EpisodeRow = { id: string; project_id: string; seq: number; title: string };
type SetRow = {
  id: string;
  episode_id: string;
  label: string;
  duration_target: number;
  segment_count: number;
};

/**
 * 画布首页要列的目标清单。
 *
 * 全局画布按项目一个；集绑定画布按「集 + 套」一个——同一集的不同套分镜各有一份画布，
 * 与送入画布时用的映射键（集 id + 套 id）一致。
 *
 * 这里只列宿主侧存在的落点，不关心画布文档是否已经建过：有没有画布由画布侧自己判断。
 */
export function listCreationCanvasTargets(): CreationCanvasTargetList {
  const db = getDatabase();
  const projects = db.prepare('SELECT id, name FROM projects ORDER BY created_at, id').all() as ProjectRow[];
  const episodes = db.prepare('SELECT id, project_id, seq, title FROM episodes ORDER BY project_id, seq, id').all() as EpisodeRow[];
  const sets = db.prepare(
    `SELECT st.id, st.episode_id, st.label, st.duration_target,
            (SELECT COUNT(*) FROM segments s WHERE s.set_id = st.id) AS segment_count
       FROM segment_sets st
      ORDER BY st.episode_id, st.duration_target, st.seq, st.id`,
  ).all() as SetRow[];

  const projectName = new Map(projects.map((row) => [row.id, row.name]));
  const targets: CreationCanvasTarget[] = projects.map((row) => ({
    kind: 'project',
    projectId: row.id,
    projectName: row.name,
    episodeId: null,
    episodeSeq: null,
    episodeTitle: null,
    setId: null,
    setLabel: null,
    durationTarget: null,
  }));

  for (const episode of episodes) {
    const name = projectName.get(episode.project_id) ?? '';
    const episodeSets = sets.filter((row) => row.episode_id === episode.id);
    // 没有分镜套的集还铺不出画布，不占首页位置。
    if (!episodeSets.length) continue;
    for (const set of episodeSets) {
      targets.push({
        kind: 'episode',
        projectId: episode.project_id,
        projectName: name,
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
