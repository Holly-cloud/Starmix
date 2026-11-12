-- 拆镜不再提供「生成前核对剧情规划」步骤：未封存的规划草稿没有入口，直接清理。
-- 已封存快照、已保存分镜和他们引用的来源不受影响。
DELETE FROM split_snapshots WHERE sealed = 0;
