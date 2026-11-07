-- 固定每次拆镜的剧情依据、规则和资产版本；旧分镜保持未验证状态。
CREATE TABLE split_snapshots (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  source_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  sealed INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0, 1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_split_snapshots_episode ON split_snapshots(episode_id, created_at);

ALTER TABLE segments ADD COLUMN split_snapshot_id TEXT REFERENCES split_snapshots(id);
ALTER TABLE segments ADD COLUMN source_index INTEGER;
ALTER TABLE segments ADD COLUMN review_hash TEXT;
ALTER TABLE shots ADD COLUMN source_json TEXT CHECK (source_json IS NULL OR json_valid(source_json));

-- 已确认的依据不可原地改写；新的规划必须有新的快照身份。
CREATE TRIGGER trg_split_snapshot_sealed
BEFORE UPDATE ON split_snapshots
WHEN OLD.sealed = 1
BEGIN
  SELECT RAISE(ABORT, '已确认的拆镜快照不可修改');
END;
