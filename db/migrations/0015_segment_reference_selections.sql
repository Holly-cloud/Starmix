-- 保存成片生成前确认的具体候选图。
-- 生成时传入的候选图不应因为资产主图或版本文字后来变化而被静默替换。

CREATE TABLE segment_reference_selections (
  segment_id    TEXT PRIMARY KEY REFERENCES segments(id) ON DELETE CASCADE,
  selection_json TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_segment_reference_selections_updated
  ON segment_reference_selections(updated_at);

ALTER TABLE outputs ADD COLUMN reference_image_ids_json TEXT;
