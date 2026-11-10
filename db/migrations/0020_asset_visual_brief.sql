-- 参考图的「形象描述」：模型看过这张图之后写的一句外形概括，绑定在这一张图上。
-- 视频提示词只带这一句，不再抄剧本里的长描述（长描述留给生图提示词）。
-- 存在 asset_images 而不是 asset_versions：一句话说的是「这张图里长什么样」，
-- 换图、删图、重画之后它就该跟着失效，不能跨图复用。
ALTER TABLE asset_images ADD COLUMN visual_brief TEXT NOT NULL DEFAULT '';
ALTER TABLE asset_images ADD COLUMN visual_brief_model TEXT;
ALTER TABLE asset_images ADD COLUMN visual_brief_at INTEGER;

-- 资产的「用户补充设定」：人告诉模型这个资产到底是什么。
-- 用于长相奇特、模型光看图认不出来的东西；生成形象描述时会一并交给模型。
ALTER TABLE assets ADD COLUMN setting_note TEXT NOT NULL DEFAULT '';
