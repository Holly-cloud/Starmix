-- 转化 H3 提示词时，模型看过参考图后写的逐图描述。
-- 与 visual_brief 分开：visual_brief 是「一句话外形」，给成片提示词用；
-- h3_brief 是「这张图里有什么」的较长描述，只在下次转化时作为参考文本交给模型。
ALTER TABLE asset_images ADD COLUMN h3_brief TEXT NOT NULL DEFAULT '';
ALTER TABLE asset_images ADD COLUMN h3_brief_model TEXT;
ALTER TABLE asset_images ADD COLUMN h3_brief_at INTEGER;
