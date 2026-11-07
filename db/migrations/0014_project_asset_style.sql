-- 项目统一美术方向；旧图片不自动认定符合新方向。
ALTER TABLE projects ADD COLUMN asset_style_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE projects ADD COLUMN asset_style_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE asset_images ADD COLUMN asset_style_hash TEXT;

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
  JOIN projects p ON p.id = a.project_id
 WHERE ai.version_content_hash <> av.content_hash
    OR COALESCE(ai.asset_style_hash, '') <> p.asset_style_hash;
