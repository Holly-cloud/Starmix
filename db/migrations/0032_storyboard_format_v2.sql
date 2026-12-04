-- 分镜格式 v2：清空旧分镜，按每镜来源拆列，删掉遗留的 prompt。
-- 破坏性：旧分镜、绑定、分镜套、旧拆镜快照、拆镜任务和关联视频记录都会清空；
-- 视频文件由迁移执行器在成功后清理一次 media/outputs。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;

BEGIN;

-- 旧分镜整体清空：先删视频记录，再删镜头/绑定/段落/套/快照/拆镜任务
DELETE FROM outputs WHERE segment_id IS NOT NULL OR job_id IN (SELECT id FROM jobs WHERE kind = 'shot_split');
DELETE FROM shot_assets;
DELETE FROM shots;
DELETE FROM segment_reference_selections;
DELETE FROM segment_reference_skips;
DELETE FROM segments;
DELETE FROM segment_sets;
DELETE FROM split_snapshots;
DELETE FROM jobs WHERE kind = 'shot_split';

-- 旧格式遗留字段
ALTER TABLE shots DROP COLUMN prompt;
ALTER TABLE shots DROP COLUMN source_json;

-- 每镜来源拆成独立列；手工新增镜头用默认空数组
ALTER TABLE shots ADD COLUMN scene_id TEXT;
ALTER TABLE shots ADD COLUMN entity_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(entity_ids_json));
ALTER TABLE shots ADD COLUMN source_span_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_span_ids_json));
ALTER TABLE shots ADD COLUMN beat_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(beat_ids_json));

COMMIT;

PRAGMA foreign_keys = ON;
