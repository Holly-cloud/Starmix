import { splitSourceStaleness, newSplitSourceCheck } from '../../split/read';
// 首页需要的读模型：一次查询把「状态 + 计数 + 标黄」全部取回来，
// 避免渲染进程发多次 IPC、也避免它自己拼状态推导逻辑。

import type { EpisodeStage, EpisodeSummary, ProjectSummary } from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';

interface EpisodeRow {
  id: string;
  project_id: string;
  seq: number;
  title: string;
  duration_target: number;
  aspect_ratio: string;
  resolution: string;
  stage: EpisodeStage;
  has_script: number;
  has_screenplay: number;
  has_assets: number;
  has_segments: number;
  has_video: number;
  segments: number;
  shots: number;
  assets: number;
  videos: number;
  stale_assets: number;
  stale_images: number;
  stale_segments: number;
  stale_shots: number;
  stale_outputs: number;
}

const EPISODES_SQL = `
  SELECT
    e.id,
    e.project_id,
    e.seq,
    e.title,
    e.duration_target,
    e.aspect_ratio,
    e.resolution,
    state.stage,
    state.has_script,
    state.has_screenplay,
    state.has_assets,
    state.has_segments,
    state.has_video,
    -- 只数默认那一套：一档可以有多套分镜，全加起来会让「这一集几段」翻倍
    (SELECT COUNT(*) FROM segments s JOIN segment_sets st ON st.id = s.set_id
      WHERE st.episode_id = e.id AND st.is_active = 1) AS segments,
    (SELECT COUNT(*) FROM shots sh JOIN segments s ON s.id = sh.segment_id WHERE s.episode_id = e.id) AS shots,
    (SELECT COUNT(*) FROM assets a WHERE a.origin_episode_id = e.id) AS assets,
    (SELECT COUNT(*) FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') AS videos,
    (SELECT COUNT(*) FROM v_stale_assets x WHERE x.episode_id = e.id) AS stale_assets,
    (SELECT COUNT(*) FROM v_stale_images x JOIN assets a ON a.id = x.asset_id WHERE a.origin_episode_id = e.id) AS stale_images,
    (SELECT COUNT(*) FROM v_stale_segments x WHERE x.episode_id = e.id) AS stale_segments,
    (SELECT COUNT(*) FROM v_stale_shots x JOIN segments s2 ON s2.id = x.segment_id WHERE s2.episode_id = e.id) AS stale_shots,
    (SELECT COUNT(*) FROM v_stale_outputs x WHERE x.episode_id = e.id) AS stale_outputs
  FROM episodes e
  JOIN v_episode_state state ON state.episode_id = e.id
  WHERE e.project_id = ?
  ORDER BY e.seq
`;

export function listProjects(): ProjectSummary[] {
  const rows = getDatabase()
    .prepare(
      `SELECT p.id, p.name, p.created_at, p.duration_default, p.aspect_default,
              (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
              (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count
         FROM projects p
        ORDER BY p.created_at`,
    )
    .all() as Array<{
    id: string;
    name: string;
    created_at: number;
    duration_default: number;
    aspect_default: string;
    episode_count: number;
    asset_count: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    episodeCount: row.episode_count,
    assetCount: row.asset_count,
    createdAt: row.created_at,
    defaults: { durationTarget: row.duration_default, aspectRatio: row.aspect_default },
  }));
}

export function listEpisodes(projectId: string): EpisodeSummary[] {
  const rows = getDatabase().prepare(EPISODES_SQL).all(projectId) as EpisodeRow[];
  const sourceCheck = newSplitSourceCheck();
  return rows.map((row) => {
    const sourceStale = splitSourceStaleness(row.id, sourceCheck);
    return {
      id: row.id,
      projectId: row.project_id,
      seq: row.seq,
      title: row.title,
      durationTarget: row.duration_target,
      aspectRatio: row.aspect_ratio,
      resolution: row.resolution,
      stage: row.stage,
      has: {
        script: row.has_script === 1,
        screenplay: row.has_screenplay === 1,
        assets: row.has_assets === 1,
        segments: row.has_segments === 1,
        video: row.has_video === 1,
      },
      counts: {
        segments: row.segments,
        shots: row.shots,
        assets: row.assets,
        videos: row.videos,
      },
      stale: {
        assets: row.stale_assets,
        images: row.stale_images,
        segments: sourceStale.segments,
        shots: row.stale_shots,
        outputs: sourceStale.outputs,
      },
    };
  });
}

export function schemaStats(): { tables: number; views: number } {
  const db = getDatabase();
  const table = db
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations'")
    .get() as { n: number };
  const view = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'view'").get() as { n: number };
  return { tables: table.n, views: view.n };
}
