-- 同一段长下可以存多套分镜（用户要求 2026-11-06）：
-- 以前 (episode_id, duration_target, seq) 是唯一键，同一档再拆一次就把上一套整档覆盖掉，
-- 想对比「同 15 秒的两种拆法」就没有回头路。现在把「套」单独抽成一张表：
-- 一集一档可以有多套，界面上切换着看，生成的视频跟着它所在那一段走。
--
-- 迁移动作：
-- 1. 建 segment_sets；把现有每个 (集, 段长) 归成「第 1 套」，不丢任何已有段落；
-- 2. segments 加 set_id，唯一键从 (episode_id, duration_target, seq) 换成 (set_id, seq)；
-- 3. 重建视图——DROP TABLE 前必须先把引用 segments 的视图删掉，否则 SQLite 报
--    「error in view v_episode_state: no such table: main.segments」；
-- 4. 关外键再 DROP，不然级联会把 shots 与 outputs 一起删光。
--
-- PRAGMA foreign_keys 在事务内是空操作，所以这个文件自己管事务，
-- 由迁移执行器识别下面这行标记后不再外包一层。见 db/migrate.mjs、src/main/db.ts。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;

BEGIN;

DROP VIEW IF EXISTS v_stale_outputs;
DROP VIEW IF EXISTS v_stale_segments;
DROP VIEW IF EXISTS v_segment_staleness;
DROP VIEW IF EXISTS v_segment_validation;
DROP VIEW IF EXISTS v_episode_state;

-- ------------------------------------------------------------
-- 分镜套
-- is_active：这一档现在用哪一套。同一 (集, 段长) 最多一套为 1，
-- 用部分唯一索引兜住，不靠应用层自觉。
-- ------------------------------------------------------------
CREATE TABLE segment_sets (
  id              TEXT PRIMARY KEY,
  episode_id      TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  duration_target INTEGER NOT NULL CHECK (duration_target IN (15, 20, 30)),
  seq             INTEGER NOT NULL CHECK (seq > 0),
  label           TEXT NOT NULL,
  prompt_version  TEXT,
  is_active       INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_at      INTEGER NOT NULL,
  UNIQUE (episode_id, duration_target, seq)
) STRICT;

CREATE INDEX idx_segment_sets_episode ON segment_sets(episode_id, duration_target);

CREATE UNIQUE INDEX idx_segment_sets_active
  ON segment_sets(episode_id, duration_target)
  WHERE is_active = 1;

INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, prompt_version, is_active, created_at)
SELECT 'set_' || lower(hex(randomblob(8))),
       s.episode_id,
       s.duration_target,
       1,
       '第 1 套',
       (SELECT s2.prompt_version FROM segments s2
         WHERE s2.episode_id = s.episode_id AND s2.duration_target = s.duration_target
         ORDER BY s2.seq LIMIT 1),
       1,
       MIN(s.created_at)
  FROM segments s
 GROUP BY s.episode_id, s.duration_target;

-- ------------------------------------------------------------
-- segments 重建：加 set_id，唯一键换成 (set_id, seq)
-- ------------------------------------------------------------
DROP TABLE IF EXISTS segments_new;

CREATE TABLE segments_new (
  id                 TEXT PRIMARY KEY,
  set_id             TEXT NOT NULL REFERENCES segment_sets(id) ON DELETE CASCADE,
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
  missing_assets     TEXT NOT NULL DEFAULT '[]',
  combat_bible       TEXT,
  soundscape         TEXT,
  music              TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (set_id, seq)
) STRICT;

INSERT INTO segments_new (
  id, set_id, episode_id, seq, title, duration_target, carry_in, carry_out,
  source_script_hash, content_hash, prompt_version,
  performance_mode, dialogue_mode, combat, missing_assets, combat_bible,
  soundscape, music, created_at, updated_at
)
SELECT
  s.id,
  (SELECT st.id FROM segment_sets st
    WHERE st.episode_id = s.episode_id AND st.duration_target = s.duration_target),
  s.episode_id, s.seq, s.title, s.duration_target, s.carry_in, s.carry_out,
  s.source_script_hash, s.content_hash, s.prompt_version,
  s.performance_mode, s.dialogue_mode, s.combat, s.missing_assets, s.combat_bible,
  s.soundscape, s.music, s.created_at, s.updated_at
FROM segments s;

DROP TABLE segments;

ALTER TABLE segments_new RENAME TO segments;

CREATE INDEX idx_segments_episode ON segments(episode_id);
CREATE INDEX idx_segments_set ON segments(set_id);

-- ------------------------------------------------------------
-- 视图重建（与当前生效定义一致；v_segment_staleness 用 0002 起的「剧本稿优先」口径）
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
