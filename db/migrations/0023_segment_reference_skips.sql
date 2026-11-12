-- 「暂不绑定」：本段已绑定、但该资产版本一张图都还没生成时，
-- 用户可以先跳过这条提醒，直接生成视频。记录按段 + 资产版本存，
-- 补齐图以后不再提醒，记录留着也无害（读取时只匹配零图版本）。

CREATE TABLE segment_reference_skips (
  segment_id       TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  asset_version_id TEXT NOT NULL REFERENCES asset_versions(id) ON DELETE CASCADE,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (segment_id, asset_version_id)
) STRICT;
