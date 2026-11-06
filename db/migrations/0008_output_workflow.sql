-- 0008：每条视频记下它是用哪份工作流生成的
--
-- 用户的要求：随时能查到这条片子当时是怎么生成的。
-- 光记工作流名不够——工作流会被重新导入、参数会被改，
-- 所以真正提交出去的那份要存成快照文件，这里只存指向它的路径。

ALTER TABLE outputs ADD COLUMN workflow_id TEXT;
ALTER TABLE outputs ADD COLUMN workflow_name TEXT;
-- 媒体库相对路径，如 outputs/ep_demo_01/<outputId>.workflow.json
ALTER TABLE outputs ADD COLUMN workflow_snapshot TEXT;
