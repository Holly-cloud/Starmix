-- 资产不再统一跟「当前生效剧本稿」标黄：小说引擎下也可以直接从小说原文提取。
-- 旧资产按 screenplay 回填，标黄口径与 0025 完全一致；新提取按实际稿件记录。

ALTER TABLE assets ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'screenplay'
  CHECK (source_kind IN ('screenplay', 'novel'));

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
  AND CASE
    WHEN a.source_kind = 'novel'
      THEN a.source_script_hash <> COALESCE(e.script_hash, '')
    ELSE a.source_script_hash <> COALESCE(NULLIF(e.screenplay_hash, ''), e.script_hash, '')
  END;
