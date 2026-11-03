-- 拆镜的多模式参数（COCO-30 / 31 / 32，已批准 2026-11-02）。
--
-- 记在段落上而不是集上，有两个实际理由：
-- 1. 同一个集里常常只有一两段打戏，武戏开关对整集全开会让模型给文戏也补冲突；
-- 2. 画页的提示词是按段落拼的，风格要跟着段落走。
-- 模式只影响提示词与生成结果，不参与镜头合法性校验；改模式会让 content_hash 变，
-- 旧视频随之标黄（见 db/lib/hash.mjs 的 segmentHash）。
--
-- 素材三档（COCO-33）用户否决，没有 source_mode 字段。

ALTER TABLE segments ADD COLUMN performance_mode TEXT NOT NULL DEFAULT 'normal'
  CHECK (performance_mode IN ('normal', 'chibi', 'rubberhose'));

ALTER TABLE segments ADD COLUMN dialogue_mode TEXT NOT NULL DEFAULT 'locked'
  CHECK (dialogue_mode IN ('locked', 'adapt'));

ALTER TABLE segments ADD COLUMN combat INTEGER NOT NULL DEFAULT 0
  CHECK (combat IN (0, 1));
