-- 分镜按段长分档存储（用户要求 2026-11-02）：
-- 同一集可以有 15 秒版与 30 秒版两份分镜，互不覆盖；同一档再拆一次就整档替换。
--
-- 唯一键从 (episode_id, seq) 改成 (episode_id, duration_target, seq)。
-- SQLite 改不了表上的 UNIQUE 约束，只能重建表。重建要做三件事：
-- 1. 先删掉引用 segments 的视图——不删的话 DROP TABLE 会报
--    「error in view v_episode_state: no such table: main.segments」，SQLite 在切表时会解析视图；
-- 2. 关外键再 DROP，否则级联会先删光 shots 与 outputs，那是真丢数据；
-- 3. 新表改名回 segments 后，把视图按原定义重建（下面是 0001/0002 的原文）。
--
-- PRAGMA foreign_keys 在事务内是空操作，所以这个文件自己管事务，
-- 由迁移执行器识别下面这行标记后不再外包一层事务。见 db/migrate.mjs、src/main/db.ts。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;

BEGIN;

DROP VIEW IF EXISTS v_stale_outputs;
DROP VIEW IF EXISTS v_stale_segments;
DROP VIEW IF EXISTS v_segment_staleness;
DROP VIEW IF EXISTS v_segment_validation;
DROP VIEW IF EXISTS v_episode_state;

DROP TABLE IF EXISTS segments_new;

CREATE TABLE segments_new (
  id                 TEXT PRIMARY KEY,
  episode_id         TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL CHECK (seq > 0),
  title              TEXT NOT NULL,
  duration_target    INTEGER NOT NULL CHECK (duration_target IN (15, 20, 30)),
  carry_in           TEXT,
  carry_out          TEXT,
  source_script_hash TEXT NOT NULL,
  content_hash       TEXT NOT NULL DEFAULT '',
  prompt_version     TEXT,
  performance_mode   TEXT NOT NULL DEFAULT 'normal'
                     CHECK (performance_mode IN ('normal', 'chibi', 'rubberhose')),
  dialogue_mode      TEXT NOT NULL DEFAULT 'locked'
                     CHECK (dialogue_mode IN ('locked', 'adapt')),
  combat             INTEGER NOT NULL DEFAULT 0 CHECK (combat IN (0, 1)),
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (episode_id, duration_target, seq)
) STRICT;

INSERT INTO segments_new (
  id, episode_id, seq, title, duration_target, carry_in, carry_out,
  source_script_hash, content_hash, prompt_version,
  performance_mode, dialogue_mode, combat, created_at, updated_at
)
SELECT
  id, episode_id, seq, title, duration_target, carry_in, carry_out,
  source_script_hash, content_hash, prompt_version,
  performance_mode, dialogue_mode, combat, created_at, updated_at
FROM segments;

DROP TABLE segments;

ALTER TABLE segments_new RENAME TO segments;

CREATE INDEX idx_segments_episode ON segments(episode_id);

-- ------------------------------------------------------------
-- 视图重建（与 0001 一致；v_segment_staleness 取 0002 的「生效稿」口径）
-- ------------------------------------------------------------

CREATE VIEW v_episode_state AS
SELECT
  e.id            AS episode_id,
  e.project_id    AS project_id,
  e.seq           AS seq,
  e.title         AS title,
  CASE WHEN e.script_hash IS NULL OR e.script_hash = '' THEN 0 ELSE 1 END AS has_script,
  CASE WHEN EXISTS (SELECT 1 FROM assets a WHERE a.origin_episode_id = e.id) THEN 1 ELSE 0 END AS has_assets,
  CASE WHEN EXISTS (SELECT 1 FROM segments s WHERE s.episode_id = e.id) THEN 1 ELSE 0 END AS has_segments,
  CASE WHEN EXISTS (SELECT 1 FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') THEN 1 ELSE 0 END AS has_video,
  CASE
    WHEN e.script_hash IS NULL OR e.script_hash = '' THEN 'empty'
    WHEN NOT EXISTS (SELECT 1 FROM segments s WHERE s.episode_id = e.id) THEN 'scripted'
    WHEN NOT EXISTS (SELECT 1 FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') THEN 'storyboarded'
    ELSE 'rendered'
  END AS stage
FROM episodes e;

CREATE VIEW v_segment_staleness AS
SELECT
  s.id          AS segment_id,
  s.episode_id,
  s.seq,
  s.title,
  CASE
    WHEN s.source_script_hash <> COALESCE(NULLIF(e.screenplay_hash, ''), e.script_hash, '')
      THEN 1 ELSE 0
  END AS script_changed,
  CASE WHEN EXISTS (
    SELECT 1 FROM shots sh
    JOIN shot_assets sa    ON sa.shot_id = sh.id
    JOIN asset_versions av  ON av.id = sa.asset_version_id
    WHERE sh.segment_id = s.id
      AND sa.asset_version_hash <> av.content_hash
  ) THEN 1 ELSE 0 END AS asset_changed
FROM segments s
JOIN episodes e ON e.id = s.episode_id;

CREATE VIEW v_stale_segments AS
SELECT
  segment_id,
  episode_id,
  seq,
  title,
  CASE
    WHEN script_changed = 1 AND asset_changed = 1 THEN 'script_and_asset_changed'
    WHEN script_changed = 1 THEN 'script_changed'
    ELSE 'asset_changed'
  END AS reason
FROM v_segment_staleness
WHERE script_changed = 1 OR asset_changed = 1;

CREATE VIEW v_stale_outputs AS
SELECT
  o.id,
  o.episode_id,
  o.segment_id,
  o.kind,
  o.provider,
  o.local_path,
  CASE
    WHEN o.source_hash IS NOT NULL AND o.source_hash <> s.content_hash THEN 'segment_changed'
    ELSE 'upstream_changed'
  END AS reason
FROM outputs o
JOIN segments s ON s.id = o.segment_id
LEFT JOIN v_segment_staleness st ON st.segment_id = s.id
WHERE (o.source_hash IS NOT NULL AND o.source_hash <> s.content_hash)
   OR st.script_changed = 1
   OR st.asset_changed = 1;

CREATE VIEW v_segment_validation AS
SELECT
  s.id            AS segment_id,
  s.episode_id,
  s.seq,
  s.duration_target,
  s.duration_target * 1000 AS target_ms,
  CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END AS expected_shots,
  COUNT(sh.id)               AS shot_count,
  COALESCE(SUM(sh.duration_ms), 0) AS total_ms,
  CASE
    WHEN COUNT(sh.id) = CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END
     AND COALESCE(SUM(sh.duration_ms), 0) = s.duration_target * 1000
    THEN 1 ELSE 0
  END AS is_valid,
  CASE
    WHEN COUNT(sh.id) <> CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END
      THEN 'shot_count'
    WHEN COALESCE(SUM(sh.duration_ms), 0) <> s.duration_target * 1000
      THEN 'duration_sum'
    ELSE NULL
  END AS violation
FROM segments s
LEFT JOIN shots sh ON sh.segment_id = s.id
GROUP BY s.id;

COMMIT;

PRAGMA foreign_keys = ON;
