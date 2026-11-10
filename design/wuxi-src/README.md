# 武戏技能原始资料（可可写作 · wuxi-action-director）

从本机安装的可可写作（characterarc 2.2.67）里原样取出，**未改一个字**，供 Starmix 做武戏技能时查阅与对照。

## 来源

```
C:\Users\Holly\AppData\Local\Programs\characterarc\resources\app.asar
  └─ resources/cloud-skill-sources/director-storyboard/
       ├─ SKILL.md                              自动分镜主技能（武戏是它的可选增强）
       ├─ references/wuxi-integration.md        武戏编入自动分镜的适配规则
       └─ modules/wuxi-action-director/         武戏本体（独立技能）
```

`MANIFEST.json` 记了每个文件的字节数、字数、行数与 sha256 前 16 位，用于以后核对「是否还是同一份」。

## 清单

| 文件 | 字节 | 字数 | 类别 |
|---|---:|---:|---|
| `wuxi-action-director/SKILL.md` | 27,514 | 9,895 | 主入口（流程、读图、节奏、写法、自检） |
| `references/fox-skeleton.md` | 7,764 | 2,776 | 结构范本（狐火赤刃） |
| `references/tianwang-skeleton.md` | 8,528 | 2,920 | 每段写法范本（天王镇山门，用户改定稿） |
| `references/camera-captions.md` | 3,362 | 1,146 | 镜头小字写法 |
| `references/vfx-speed-scene.md` | 10,364 | 3,558 | 特效、速度、场景、群体、转场 |
| `references/vfx-sound-faxiang.md` | 4,967 | 1,683 | 特效贴附、音效、法相出场与崩解 |
| `references/lessons.md` | 24,963 | 8,577 | 实测教训：用户原话 → 原因 → 规则 |
| `references/long-story.md` | 7,965 | 2,771 | 一分钟以上长片、台词、请神与斗法、版权 |
| `references/video-reconstruction.md` | 4,663 | 1,712 | 从打斗视频反推提示词 |
| `references/case-rewrite.md` | 25,205 | 8,536 | 旧提示词改成现行格式（含两篇改写范例） |
| `references/examples-zhanlong.md` | 39,388 | 13,393 | 《斩龙》长片五段成稿（用户确认） |
| `references/examples-yizhong.md` | 14,707 | 5,000 | 视频反推范例《异种纪元·下「一剑」》 |
| `scripts/check_prompt.py` | 14,824 | 8,797 | 成稿机械检查（约 300 行） |
| `skill.publish.json` | 1,281 | 615 | 发布元数据（能力描述、标签） |
| `agents/openai.yaml` | 378 | 180 | 代理界面文案 |
| `references/wuxi-integration.md` | 21,320 | 7,614 | 武戏编入 15/20/30 秒分镜表的适配层 |
| `main-skill-自动分镜-SKILL.md` | 57,079 | 21,332 | 宿主技能全文，只作上下文参考 |

文字合计 **274,272 字节 / 约 9.1 万字**（含重复的宿主技能）。武戏本体（不含宿主技能）约 21.7 万字节。

## 两张案例图

`wuxi-action-director/assets/case-images/` 下有两张 webp（狐火剑客、狐耳少女），是用户当时自己给的参考图。**只留在本目录，不随安装包发布**：它们是素材，不是规则。

## 别把这里当成运行时的技能

`skills/` 下的目录才是应用真正加载的技能，各有 `skill.json`。本目录是「资料库」，给人看、给编译用的，应用不会读它。要落地成技能，见 `../../docs/plans/wuxi-skill.md`。

## 为什么不能直接整包塞给模型

`lessons.md` 里有一条用户实测结论：约束太多，模型会变保守；字数太多，每一句的分量都被稀释。这套资料是给**会自己翻文件的智能体**准备的（按需读取），不是一次性喂给模型的提示词。Starmix 是一次调用出结果，必须先把资料编译成一份能执行的规则，再决定哪些按题材追加。规划里给了字节预算。
