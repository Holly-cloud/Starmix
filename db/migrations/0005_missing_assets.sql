-- 0005：拆镜缺资产清单
--
-- 拆镜时要用、但资产库里没有的名字；提示去补建，而不是塞一个绑不上的名字进镜头。
-- 存 JSON 数组字符串，与 segments 的其他文本字段风格一致。

ALTER TABLE segments ADD COLUMN missing_assets TEXT NOT NULL DEFAULT '[]';
