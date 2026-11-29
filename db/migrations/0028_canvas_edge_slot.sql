-- 画布连线加素材位：首帧 / 尾帧 / 参考图 / 参考音频。
-- 老数据留 NULL，读取时按来源节点类型兜底成 image / audio，不改写历史行。
ALTER TABLE creation_canvas_edges ADD COLUMN slot TEXT;
