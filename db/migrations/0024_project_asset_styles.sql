-- 项目全局资产风格归资产生成域：从 projects 列迁到独立表，
-- 让资产提取域不再读 projects 里的风格字段，两个子域只经契约交互。

CREATE TABLE project_asset_styles (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  style_json TEXT NOT NULL DEFAULT '{}',
  style_hash TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
) STRICT;

INSERT INTO project_asset_styles (project_id, style_json, style_hash, updated_at)
SELECT id, asset_style_json, asset_style_hash, updated_at FROM projects;

DROP VIEW v_stale_images;

CREATE VIEW v_stale_images AS
SELECT ai.id AS image_id, ai.asset_version_id, av.asset_id, a.name AS asset_name,
       av.label AS version_label, av.is_locked, ai.file_path,
       CASE WHEN ai.version_content_hash <> av.content_hash THEN 'description_changed'
            WHEN ai.asset_style_hash IS NULL THEN 'style_unverified'
            ELSE 'style_changed' END AS reason
  FROM asset_images ai
  JOIN asset_versions av ON av.id = ai.asset_version_id
  JOIN assets a ON a.id = av.asset_id
  LEFT JOIN project_asset_styles ps ON ps.project_id = a.project_id
 WHERE ai.version_content_hash <> av.content_hash
    OR COALESCE(ai.asset_style_hash, '') <> COALESCE(ps.style_hash, '');

ALTER TABLE projects DROP COLUMN asset_style_json;
ALTER TABLE projects DROP COLUMN asset_style_hash;
