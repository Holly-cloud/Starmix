-- 移除「剧情审阅」：审阅表与 segments 上三个审阅列不再使用。
-- 删列要先关外键（segments.semantic_review_id 指向审阅表），
-- 而 PRAGMA foreign_keys 在事务里是空操作，所以本文件自己管事务。
-- migrate:no-transaction

PRAGMA foreign_keys = OFF;

BEGIN;

ALTER TABLE segments DROP COLUMN semantic_review_id;
ALTER TABLE segments DROP COLUMN semantic_review_hash;
ALTER TABLE segments DROP COLUMN review_hash;

-- 索引与不可变触发器随表一起删掉，不必单独处理
DROP TABLE IF EXISTS split_semantic_reviews;

COMMIT;

PRAGMA foreign_keys = ON;
