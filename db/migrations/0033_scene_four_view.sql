-- 场景四视图：一份由已保存视觉设定展开的四视角文本，与每张切图对应的视角标签。
--
-- four_view_prompt 是派生缓存，不是新的事实来源：描述或生图提示词一改就清空，
-- 下次生成四视图时按新设定重新展开。它不进 content_hash，避免同一份事实出现两个指纹。
ALTER TABLE asset_versions ADD COLUMN four_view_prompt TEXT;

-- 空串表示普通图（角色三视图、道具、单张场景都保持空）；四视图切图写 front / top / back / back-top。
ALTER TABLE asset_images ADD COLUMN view_label TEXT NOT NULL DEFAULT '';
