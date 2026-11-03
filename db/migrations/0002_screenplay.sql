-- 剧本稿：由小说原文派生的剧本格式文本（COCO-19 / COCO-23，已批准 2026-11-02）。
--
-- 三条不变量：
-- 1. 原文不动。script_text 永远是导入或手写的那份；剧本稿只是派生物。
-- 2. screenplay_source_hash 记「转换时原文的指纹」。原文再改，剧本稿标过期，
--    而不是被悄悄当成新稿。
-- 3. 段落拆的是哪一份，就把哪一份的指纹写进 segments.source_script_hash；
--    v_segment_staleness 改成与「当前生效的那份」比对（剧本稿优先），
--    这样转剧本、改剧本都会让旧分镜自动标黄，而改原文不会误伤剧本稿拆出来的段。

ALTER TABLE episodes ADD COLUMN screenplay_text TEXT NOT NULL DEFAULT '';

ALTER TABLE episodes ADD COLUMN screenplay_hash TEXT;

ALTER TABLE episodes ADD COLUMN screenplay_source_hash TEXT;

ALTER TABLE episodes ADD COLUMN screenplay_prompt_version TEXT;

ALTER TABLE episodes ADD COLUMN screenplay_updated_at INTEGER;

-- 视图随「生效稿」改口径：有剧本稿就比剧本稿，没有就比原文。
DROP VIEW IF EXISTS v_segment_staleness;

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
