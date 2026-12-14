import { splitSourceStaleness } from '../../../storyboard';
// 「文」模块的读模型与写入。
// 手工改动的判定不额外存字段：拿「原文按章拼装」的指纹和 episode.script_hash 比，
// 不一致就是改过——这样覆盖导入前能准确告诉用户会冲掉哪几集的手工修改。

import { getDatabase } from '../../../../platform/core/db';
import { hashText } from '../../../../../db/lib/hash.mjs';
import { assembleScript } from '../../screenplay';
import type { EpisodeDetail, SaveScriptResult } from '../../../../platform/contract';

interface EpisodeCore {
  id: string;
  seq: number;
  title: string;
  script_text: string;
  script_hash: string | null;
  duration_target: number;
  aspect_ratio: string;
  resolution: string;
  updated_at: number;
  source_document_id: string | null;
  chapter_from: number;
  chapter_to: number;
}

export function hasManualEdits(episode: {
  script_hash: string | null;
  source_document_id: string | null;
  chapter_from: number;
  chapter_to: number;
}): boolean {
  if (!episode.script_hash) return false;
  if (!episode.source_document_id) return true;

  const chapters = getDatabase()
    .prepare(
      'SELECT title, content FROM chapters WHERE document_id = ? AND seq BETWEEN ? AND ? ORDER BY seq',
    )
    .all(episode.source_document_id, episode.chapter_from, episode.chapter_to) as Array<{
    title: string;
    content: string;
  }>;

  if (chapters.length === 0) return true;
  return hashText(assembleScript(chapters)) !== episode.script_hash;
}

export function getEpisodeDetail(episodeId: string): EpisodeDetail | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT id, seq, title, script_text, script_hash, duration_target, aspect_ratio, resolution,
              updated_at, source_document_id, chapter_from, chapter_to
       FROM episodes WHERE id = ?`,
    )
    .get(episodeId) as EpisodeCore | undefined;
  if (!row) return null;

  const chapters = row.source_document_id
    ? (db
        .prepare(
          `SELECT seq, title, content FROM chapters
           WHERE document_id = ? AND seq BETWEEN ? AND ? ORDER BY seq`,
        )
        .all(row.source_document_id, row.chapter_from, row.chapter_to) as Array<{
        seq: number;
        title: string;
        content: string;
      }>)
    : [];

  const count = (sql: string): number => (db.prepare(sql).get(episodeId) as { n: number }).n;

  const sourceStale = splitSourceStaleness(episodeId);
  return {
    id: row.id,
    seq: row.seq,
    title: row.title,
    scriptText: row.script_text,
    charCount: row.script_text.length,
    updatedAt: row.updated_at,
    durationTarget: row.duration_target,
    aspectRatio: row.aspect_ratio,
    resolution: row.resolution,
    chapterFrom: row.chapter_from,
    chapterTo: row.chapter_to,
    chapters: chapters.map((chapter) => ({
      seq: chapter.seq,
      title: chapter.title,
      charCount: chapter.content.length,
    })),
    counts: {
      segments: count('SELECT COUNT(*) AS n FROM segments WHERE episode_id = ?'),
      shots: count(
        'SELECT COUNT(*) AS n FROM shots WHERE segment_id IN (SELECT id FROM segments WHERE episode_id = ?)',
      ),
      assets: count('SELECT COUNT(*) AS n FROM assets WHERE origin_episode_id = ?'),
      videos: count("SELECT COUNT(*) AS n FROM outputs WHERE episode_id = ? AND kind = 'video'"),
    },
    stale: {
      assets: count('SELECT COUNT(*) AS n FROM v_stale_assets WHERE episode_id = ?'),
      images: count(
        'SELECT COUNT(*) AS n FROM v_stale_images WHERE asset_id IN (SELECT id FROM assets WHERE origin_episode_id = ?)',
      ),
      segments: sourceStale.segments,
      outputs: sourceStale.outputs,
    },
    manualEdits: hasManualEdits(row),
  };
}

const ASPECT_RATIOS = ['16:9', '9:16', '1:1'];

/** 画幅在拆镜准备页按集选择；改完旧分镜快照会因画幅不一致而失效 */
export function setEpisodeAspect(episodeId: string, aspectRatio: string): void {
  if (!ASPECT_RATIOS.includes(aspectRatio)) throw new Error('画幅只能是 16:9、9:16 或 1:1');
  const result = getDatabase()
    .prepare('UPDATE episodes SET aspect_ratio = ?, updated_at = ? WHERE id = ?')
    .run(aspectRatio, Date.now(), episodeId);
  if (result.changes === 0) throw new Error('这一集不存在，可能已被删除');
}

export function saveEpisodeScript(episodeId: string, text: string): SaveScriptResult {
  const db = getDatabase();
  const row = db.prepare('SELECT script_hash FROM episodes WHERE id = ?').get(episodeId) as
    | { script_hash: string | null }
    | undefined;
  if (!row) throw new Error('这一集不存在，可能已被删除');

  const hash = hashText(text);
  db.prepare('UPDATE episodes SET script_text = ?, script_hash = ?, updated_at = ? WHERE id = ?').run(
    text,
    hash,
    Date.now(),
    episodeId,
  );

  return { hash, charCount: text.length, changed: hash !== row.script_hash };
}
