-- COCO-43/44（已批准 2026-11-06）：区分设定板与道具单件图。
-- 既有记录不变，旧版 front 角色图继续按单人像兼容展示。
-- SQLite 3.51 支持 ALTER TABLE ADD CHECK 但不支持修改既有 CHECK；重建表以保留索引与外键语义。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;
BEGIN;

DROP VIEW v_stale_images;

CREATE TABLE asset_images_new (
  id                   TEXT PRIMARY KEY,
  asset_version_id     TEXT NOT NULL REFERENCES asset_versions(id) ON DELETE CASCADE,
  role                 TEXT NOT NULL CHECK (role IN ('front', 'side', 'back', 'expression', 'scene', 'sheet', 'prop', 'other')),
  file_path            TEXT NOT NULL,
  width                INTEGER,
  height               INTEGER,
  source               TEXT NOT NULL CHECK (source IN ('generated', 'uploaded', 'extracted')),
  is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  version_content_hash TEXT NOT NULL,
  job_id               TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL
) STRICT;

INSERT INTO asset_images_new
SELECT id, asset_version_id, role, file_path, width, height, source, is_primary,
       version_content_hash, job_id, created_at
  FROM asset_images;

DROP TABLE asset_images;
ALTER TABLE asset_images_new RENAME TO asset_images;
CREATE INDEX idx_asset_images_version ON asset_images(asset_version_id);

CREATE VIEW v_stale_images AS
SELECT
  ai.id              AS image_id,
  ai.asset_version_id,
  av.asset_id,
  a.name             AS asset_name,
  av.label           AS version_label,
  av.is_locked,
  ai.file_path,
  'description_changed' AS reason
FROM asset_images ai
JOIN asset_versions av ON av.id = ai.asset_version_id
JOIN assets a          ON a.id = av.asset_id
WHERE ai.version_content_hash <> av.content_hash;

COMMIT;
PRAGMA foreign_keys = ON;
