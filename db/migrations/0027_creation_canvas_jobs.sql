-- migrate:no-transaction
-- 自由创作任务没有所属 episode，需用明确的 creation_canvas_node 目标类型；
-- 保留所有旧 job，并让输出与 split run 仍指向同名 jobs 表。
PRAGMA foreign_keys = OFF;
BEGIN;

CREATE TABLE jobs_new (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id     TEXT REFERENCES episodes(id) ON DELETE CASCADE,
  target_type    TEXT NOT NULL CHECK (target_type IN ('episode', 'segment', 'asset', 'asset_version', 'shot', 'creation_canvas_node')),
  target_id      TEXT,
  kind           TEXT NOT NULL CHECK (kind IN ('script_split', 'asset_extract', 'shot_split', 'image_gen', 'video_gen', 'export')),
  node_id        TEXT,
  request_key    TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  progress       INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  input_json     TEXT,
  output_json    TEXT,
  error_code     TEXT,
  error_message  TEXT,
  created_at     INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER,
  UNIQUE (request_key)
) STRICT;

INSERT INTO jobs_new (
  id, project_id, episode_id, target_type, target_id, kind, node_id, request_key,
  status, progress, input_json, output_json, error_code, error_message,
  created_at, started_at, finished_at
)
SELECT id, project_id, episode_id, target_type, target_id, kind, node_id, request_key,
       status, progress, input_json, output_json, error_code, error_message,
       created_at, started_at, finished_at
  FROM jobs;

DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;

CREATE INDEX idx_jobs_episode ON jobs(episode_id);
CREATE INDEX idx_jobs_status ON jobs(status);
CREATE INDEX idx_jobs_target ON jobs(target_type, target_id);

COMMIT;
PRAGMA foreign_keys = ON;
