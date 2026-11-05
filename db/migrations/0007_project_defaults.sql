-- 0007：项目级默认设置
--
-- 新建项目时定下「每集默认段长」与「画幅」，之后导入小说建出来的每一集都用它。
-- 短剧多数是竖屏，而此前导入把 30 秒 / 16:9 写死在代码里，用户在新设备上
-- 连项目都建不出来，更没处改这两项。
--
-- 已有项目落回默认值，与旧行为一致，不需要数据回填。

ALTER TABLE projects ADD COLUMN duration_default INTEGER NOT NULL DEFAULT 30
  CHECK (duration_default IN (15, 20, 30));

ALTER TABLE projects ADD COLUMN aspect_default TEXT NOT NULL DEFAULT '16:9'
  CHECK (aspect_default IN ('16:9', '9:16', '1:1'));
