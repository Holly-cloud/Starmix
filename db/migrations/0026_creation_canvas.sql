CREATE TABLE creation_canvases (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  viewport_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id)
) STRICT;

CREATE INDEX idx_creation_canvases_project ON creation_canvases(project_id, updated_at);

CREATE TABLE creation_canvas_nodes (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL REFERENCES creation_canvases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'asset_image', 'local_image')),
  position_x REAL NOT NULL,
  position_y REAL NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_creation_canvas_nodes_canvas ON creation_canvas_nodes(canvas_id, created_at);

CREATE TABLE creation_canvas_edges (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL REFERENCES creation_canvases(id) ON DELETE CASCADE,
  source_node_id TEXT NOT NULL REFERENCES creation_canvas_nodes(id) ON DELETE CASCADE,
  target_node_id TEXT NOT NULL REFERENCES creation_canvas_nodes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (source_node_id, target_node_id),
  CHECK (source_node_id <> target_node_id)
) STRICT;

CREATE INDEX idx_creation_canvas_edges_canvas ON creation_canvas_edges(canvas_id, position);

CREATE TABLE creation_canvas_runs (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL REFERENCES creation_canvases(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  prompt TEXT NOT NULL,
  input_json TEXT NOT NULL,
  file_path TEXT,
  provider_task_id TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
) STRICT;

CREATE INDEX idx_creation_canvas_runs_node ON creation_canvas_runs(node_id, created_at);
