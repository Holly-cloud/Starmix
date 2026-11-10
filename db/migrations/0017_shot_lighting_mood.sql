-- 将光线和情绪从 action 自由文本中拆成可编辑、可追踪的镜头字段。
-- 字段允许为空，兼容旧分镜与尚未升级的自定义技能。
ALTER TABLE shots ADD COLUMN lighting TEXT;
ALTER TABLE shots ADD COLUMN mood TEXT;
