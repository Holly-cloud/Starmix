-- 独立剧情审阅按具体内容留痕。模型结论及人工确认均追加记录，不能原地改为“通过”。
CREATE TABLE split_semantic_reviews (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES split_snapshots(id) ON DELETE CASCADE,
  source_index INTEGER NOT NULL CHECK (source_index > 0),
  content_hash TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('passed', 'blocked', 'uncertain', 'error', 'accepted')),
  input_json TEXT NOT NULL CHECK (json_valid(input_json)),
  review_json TEXT NOT NULL CHECK (json_valid(review_json)),
  parent_review_id TEXT REFERENCES split_semantic_reviews(id),
  acceptance_note TEXT,
  created_at INTEGER NOT NULL,
  CHECK ((result = 'accepted' AND parent_review_id IS NOT NULL AND length(trim(acceptance_note)) >= 5)
      OR (result <> 'accepted' AND parent_review_id IS NULL AND acceptance_note IS NULL))
) STRICT;
CREATE INDEX idx_split_semantic_reviews_content ON split_semantic_reviews(snapshot_id, source_index, content_hash, created_at);
CREATE TRIGGER trg_split_semantic_reviews_immutable BEFORE UPDATE ON split_semantic_reviews
BEGIN SELECT RAISE(ABORT, '剧情审阅记录不可修改，请重新审阅'); END;
ALTER TABLE segments ADD COLUMN semantic_review_id TEXT REFERENCES split_semantic_reviews(id);
ALTER TABLE segments ADD COLUMN semantic_review_hash TEXT;
