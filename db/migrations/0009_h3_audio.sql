-- 0009：段级两条音轨
--
-- MiniMax H3 是音视频一体的模型，提示词里有两个固定声音字段：
--   overall_soundscape —— 整段的环境音、拟音、非语言人声（风、雨、脚步、呼吸）
--   non_diegetic_music —— 角色听不到、只有观众听的画外配乐
--
-- 它们管整段，不属于任何一镜。写进镜头里会被逐镜重复，每条各说一遍，
-- 模型反而抓不到「整段的底噪是什么」。所以单独两列，由 H3 版拆镜一并产出。
--
-- 其他分镜技能不产出这两段，留空即可，不影响任何现有逻辑。

ALTER TABLE segments ADD COLUMN soundscape TEXT;
ALTER TABLE segments ADD COLUMN music TEXT;
