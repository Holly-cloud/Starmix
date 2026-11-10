-- 群像角色（2026-11-10）：角色资产可标记为群像，并生成群像定妆图。
-- SQLite 不能修改既有 CHECK；重建 asset_images 以允许 role='group'，保留全部列与视图。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;
BEGIN;

DROP VIEW IF EXISTS v_stale_images;

CREATE TABLE asset_images_new (
  id                   TEXT PRIMARY KEY,
  asset_version_id     TEXT NOT NULL REFERENCES asset_versions(id) ON DELETE CASCADE,
  role                 TEXT NOT NULL CHECK (role IN ('front', 'side', 'back', 'expression', 'scene', 'sheet', 'prop', 'group', 'other')),
  file_path            TEXT NOT NULL,
  width                INTEGER,
  height               INTEGER,
  source               TEXT NOT NULL CHECK (source IN ('generated', 'uploaded', 'extracted')),
  is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  version_content_hash TEXT NOT NULL,
  asset_style_hash     TEXT,
  job_id               TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL
) STRICT;

INSERT INTO asset_images_new
SELECT id, asset_version_id, role, file_path, width, height, source, is_primary,
       version_content_hash, asset_style_hash, job_id, created_at
  FROM asset_images;

DROP TABLE asset_images;
ALTER TABLE asset_images_new RENAME TO asset_images;
CREATE INDEX idx_asset_images_version ON asset_images(asset_version_id);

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

ALTER TABLE assets ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0 CHECK (is_group IN (0, 1));

COMMIT;

PRAGMA foreign_keys = ON;
