-- 小说原文只作为改编来源，剧本稿才是后续生产的唯一依据。
--
-- 1. v_episode_state 补 has_screenplay：首页据此决定「文」是否完成、图/镜/画是否解锁。
-- 2. v_stale_assets 的比对口径从「原文」改为「当前生效稿」：
--    有剧本稿时比剧本稿，还没有剧本稿时才回退到原文，兼容旧资产。
--    这样转剧本、改剧本都会让资产标黄，而改原文不会误伤按剧本稿提取的资产。

DROP VIEW IF EXISTS v_episode_state;

CREATE VIEW v_episode_state AS
SELECT
  e.id AS episode_id,
  e.project_id AS project_id,
  e.seq AS seq,
  e.title AS title,
  CASE WHEN e.script_hash IS NULL OR e.script_hash = '' THEN 0 ELSE 1 END AS has_script,
  CASE WHEN e.screenplay_hash IS NULL OR e.screenplay_hash = '' THEN 0 ELSE 1 END AS has_screenplay,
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

DROP VIEW IF EXISTS v_stale_assets;

CREATE VIEW v_stale_assets AS
SELECT
  a.id        AS asset_id,
  a.project_id,
  a.name,
  a.asset_type,
  a.origin_episode_id AS episode_id,
  'script_changed'    AS reason
FROM assets a
JOIN episodes e ON e.id = a.origin_episode_id
WHERE a.source_script_hash IS NOT NULL
  AND a.source_script_hash <> COALESCE(NULLIF(e.screenplay_hash, ''), e.script_hash, '');
