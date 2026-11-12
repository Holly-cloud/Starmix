-- 资产别名：同一事物在剧本里有不同叫法时，仍能归到同一资产。
-- 存 JSON 字符串数组；写入前由主进程按「项目 + 资产类型」做唯一性校验。
ALTER TABLE assets ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]';
