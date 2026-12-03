-- 小说引擎直接以 script_text 为来源，段落需要记住自己依据的是哪份原文。
-- 旧段落全部按 screenplay 回填，剧本稿口径保持原样；小说段落只跟 script_hash 比较，
-- 不再因为 screenplay_text 为空或被改写而误标黄。

ALTER TABLE segments ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'screenplay'
  CHECK (source_kind IN ('screenplay', 'novel'));

DROP VIEW IF EXISTS v_stale_outputs;
DROP VIEW IF EXISTS v_stale_segments;
DROP VIEW IF EXISTS v_segment_staleness;

CREATE VIEW v_segment_staleness AS
SELECT
  s.id AS segment_id,
  s.episode_id,
  s.seq,
  s.title,
  CASE
    WHEN s.source_kind = 'novel'
      THEN CASE WHEN s.source_script_hash <> COALESCE(e.script_hash, '') THEN 1 ELSE 0 END
    ELSE CASE WHEN s.source_script_hash <> COALESCE(NULLIF(e.screenplay_hash, ''), e.script_hash, '') THEN 1 ELSE 0 END
  END AS script_changed,
  CASE WHEN EXISTS (
    SELECT 1 FROM shots sh
    JOIN shot_assets sa ON sa.shot_id = sh.id
    JOIN asset_versions av ON av.id = sa.asset_version_id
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
