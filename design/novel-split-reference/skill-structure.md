# 「自动分镜」技能结构分析

## 1. 身份与版本

| 项目 | 值 |
| --- | --- |
| 技能目录名 | `director-storyboard` |
| 技能 ID | `director-storyboard-short-drama` |
| 显示名 | 自动分镜 |
| 内容版本（SKILL.md） | `1.12.1` |
| 发布包版本（安装状态） | `1.0.52` |
| 最低客户端 | `2.2.99` |
| 发布渠道 | `stable` |
| 支持 Agent | `codex`、`claude`、`opencode` |
| 离线能力 | `offlineCapable: true` |
| 本机安装状态 | `ready` / `compatible` |
| 本机物化目录 | `C:\可可写作数据\cloud-skills\accounts\<accountHash>\materialized\director-storyboard-short-drama\1.0.52-2efb8b67...` |

技能包位于安装包 `resources\cloud-skill-sources\director-storyboard`，并已由应用同步为当前账号的云技能。两者逐文件 SHA-256 完全一致。

## 2. 文件规模与目录结构

- 文件总数：126
- 总字节：1,564,262（约 1.49 MiB）
- 目录分布：

| 位置 | 文件数 | 字节 | 说明 |
| --- | ---: | ---: | --- |
| 根目录 | 3 | 22,204 | `SKILL.md`、`skill.publish.json`、`storyboard-routing.json` |
| `agents\` | 1 | 373 | `openai.yaml` 展示与默认提示词 |
| `references\` 根层 | 35 | 363,279 | 输入、表演、运镜、输出契约、流程、质检等 |
| `references\genres\` | 18 | 81,736 | 每类题材一个文件 |
| `references\modules\` | 49 | 185,323 | 每项表现模块一个文件 |
| `modules\wuxi-action-director\` | 17 | 754,013 | 内嵌武戏子技能（含 2 张案例图） |
| `scripts\` | 3 | 157,334 | 分镜/交付校验脚本与测试 |

目录树（省略单文件明细）：

```text
director-storyboard/
├─ SKILL.md
├─ skill.publish.json
├─ storyboard-routing.json
├─ agents/
│  └─ openai.yaml
├─ references/
│  ├─ output-contract.md
│  ├─ production-workflow.md
│  ├─ quality-checklist.md
│  ├─ continuity-input.md
│  ├─ novel-input.md
│  ├─ novel-input-continuity.md
│  ├─ screenplay-common.md
│  ├─ screenplay-verbatim.md
│  ├─ screenplay-adapted.md
│  ├─ screenplay-input.md
│  ├─ native-performance.md
│  ├─ q-expression-table.md
│  ├─ abstract-performance-table.md
│  ├─ manic-performance-table.md
│  ├─ ai-expression-emotions.md
│  ├─ ai-expression-library.md
│  ├─ ai-expression-source.txt
│  ├─ animation-performance-common.md
│  ├─ wild-camera.md
│  ├─ wild-camera-accent.md
│  ├─ wild-camera-balanced.md
│  ├─ emotion-impact-restrained.md
│  ├─ aspect-ratio-9x16.md
│  ├─ aspect-ratio-16x9.md
│  ├─ audio-accent-beat.md
│  ├─ audio-full-bgm.md
│  ├─ audio-editor-lyric-bgm.md
│  ├─ medium-live-action.md
│  ├─ medium-comic-3d.md
│  ├─ medium-comic-2d.md
│  ├─ storyboard-content-review.md
│  ├─ wuxi-integration.md
│  ├─ delivery-summary.md
│  ├─ golden-example-chapter28.md
│  ├─ golden-example-structure.md
│  ├─ genres/            （18 个题材）
│  └─ modules/           （49 个模块）
├─ modules/
│  └─ wuxi-action-director/
│     ├─ SKILL.md
│     ├─ skill.publish.json
│     ├─ agents/openai.yaml
│     ├─ assets/case-images/*.webp（2 张）
│     ├─ references/（11 个武戏资料）
│     └─ scripts/check_prompt.py
└─ scripts/
   ├─ validate_storyboard.py
   ├─ validate_chapter_delivery.py
   └─ test_storyboard_validation.py
```

## 3. `SKILL.md` 的规则结构

`SKILL.md`（12,513 字节）由 YAML front matter 与正文组成：

- front matter：`name: director-storyboard`、description、`metadata.version: 1.12.1`
- 正文核心：
  1. **按选择读取**：`storyboard-routing.json` v5 是唯一运行时资料清单；只读 `common`、恰好一个 `source`、恰好一个 `performance`、已开启的 `optional`，再按选择读一个 `genres` 与已勾选 `modules`。
  2. **独立维度**：运镜 `off/accent/balanced/full`、情绪 `off/restrained/extreme`、画幅 `9:16/16:9`、载体 `live-action/comic-3d/comic-2d`、声音 `no-bgm/editor-lyric-bgm/accent-beat/full-bgm`。
  3. **按选择隔离**：未选的题材/模块/表演/运镜/可选增强正文不进入本次创作；路径存在不等于应读取正文。
  4. **模块纪律**：`emotion-impact` 启用即按极端情绪强化执行；`hero-moment` 与 `model-beat` 有父子依赖；`simple-costume` 为全片全局纪律。
  5. **交付边界**：一次输出完整 Markdown，不输出内部思考/JSON/隐藏标记；宿主先保存，再做独立软校验；失败或取消保留已生成稿。
  6. **兼容性**：v5 允许旧包缺省 4 项新增模块与人工配乐资料；v2–v4 保留原 27 项模块必需；仅显式选中缺失项时才要求同步技能包。

## 4. 路由 `storyboard-routing.json` v5

路由把「本次选项」映射到具体资料文件，避免整包加载：

| 路由组 | 条目 | 内容 |
| --- | ---: | --- |
| `common` | 4 | 输出契约、质检清单、连续性输入、制作流程 |
| `source.novel` | 4 | 小说输入、黄金样例第 28 章、结构样例、小说连续性 |
| `source.screenplay-verbatim` | 2 | 剧本共用、原词规则 |
| `source.screenplay-adapted` | 3 | 剧本共用、删改规则、结构样例 |
| `performance.native` | 1 | 正常表演 |
| `performance.q-expression` | 3 | 情绪库、动画表演共性、Q 版规则 |
| `performance.abstract-performance` | 3 | 情绪库、动画表演共性、抽象表演规则 |
| `performance.manic-performance` | 2 | 情绪库、癫狂表演规则 |
| `camera.wild/accent/balanced` | 1+1+1 | 全程狂野、节拍爆发、张弛交替 |
| `optional.wuxi` | 10 | 武戏整合说明、子技能 SKILL、镜头字幕与 8 份武戏参考 |
| `optional.content-review` | 1 | 分镜内容审查 |
| `genres` | 18 | 现代甜宠、古风情感、都市逆袭、玄幻修仙、末世、公路、科幻、悬疑、规则怪谈、萌宝、家庭、历史权谋、沙雕轻喜、年代生活、复仇虐恋、都市异能、重生复仇、穿书系统 |
| `modules` | 49 | 表现模块，详见下节 |
| `emotion.restrained` | 1 | 写实强压 |
| `framing.9:16` / `16:9` | 2 | 画幅规则 |
| `audio.accent-beat/full-bgm/editor-lyric-bgm` | 3 | 高光卡点、全程 BGM、剪映人工歌词配乐建议 |
| `medium.live-action/comic-3d/comic-2d` | 3 | 真人、3D 国漫、2D 漫剧 |

宿主侧会校验该文件：≤128 KB、路径总数 ≤200、模块 ID 必须被客户端支持、题材/模块路径必须逐项对应、各维度资料不得重叠。

## 5. 49 项表现模块

分组统计：

| 分组 | 数量 | 示例 |
| --- | ---: | --- |
| 镜头语言与空间表达 | 10 | `action-montage`、`scale-reveal`、`subjective-zoom`、`picture-in-picture`、`motivated-light`、`hero-moment`、`aura-suppression`、`past-present-contrast`、`micro-tension-closeup`、`opening-3s-hook` |
| 情绪表达 | 1 | `emotion-impact` |
| 剧种专属大片模板（Seedance 视频提示词） | 5 | `xianxia-spectacle-fight`、`xianxia-cultivation`、`xianxia-extreme-vfx`、`guoman-romance-pull`、`guoman-emotion-swing` |
| 沙雕爆款漫剧效果 | 3 | `toon-physics-chase`、`extreme-gag-morph`、`chibi-contrast-scale` |
| 未分组 | 30 | 消息/通话/直播/弹幕、回忆、系统、异能、身份揭示、萌宝、喜剧反应、人群、光路、微表情等 |

依赖与限制：

- `model-beat` 必须同时启用 `hero-moment`。
- `simple-costume` 是全局纪律，自动附加到每个片段，不占合批额度。
- `action-montage`、`pixel-game`、`ability-transform`、`xianxia-spectacle-fight`、`xianxia-extreme-vfx` 属于独占专项，必须单段聚焦生成。
- 重模块每批最多 2 项，非全局模块每批最多 3 项，每批最多 2 个视频段。

## 6. 输出契约

`references/output-contract.md` 规定固定版式，共 6 个编号部分：

1. **文档头部**：`# <章节编号>《<章节名>》分镜 v<版本>`，含「项目启动配置」与「五维导演规划」：
   - 绝对主体与动势
   - 环境场与情绪
   - 摄影调度
   - 时间与情绪
   - 美学与声音
2. **视觉与连续性锁定**
3. **分镜大纲**
4. **B-ID / G-ID 导演节拍封装摘要**
5. **视频分镜块**：
   - `## 视频编号01｜<段落标题>`
   - `←承上...；人物表演：...`
   - `场景：` / `人物：` / `道具：` / `总时长：`
   - 固定五列表格：`镜号 | 时长 | 景别 / 机位 / 运动 | 画面与动作 | 对白 / 音效`
   - 段末 `←衔接至视频编号XX`
6. **自检尾部**：`## 自检` 勾选清单

固定镜头数与时长：

| 时长 | 镜头数 | 单镜时长 |
| --- | ---: | --- |
| 30 秒 | 10 | 2–4 秒 |
| 20 秒 | 7 | 2–4 秒 |
| 15 秒 | 5 | 2–4 秒 |

台词容量规则：自然中文约 3.5–4.2 字/秒，绝不超过 5 字/秒；单镜按 1–4 秒分档限制字数，超长句必须由同一说话人在相邻镜头连续说完。

## 7. 制作流程

`references/production-workflow.md` 的六个步骤：

1. 先做五维导演规划
2. 锁定视觉和连续性
3. 生成分镜大纲
4. 生成 B-ID / G-ID 节拍封装摘要
5. 编写逐视频镜头表（含信息密度、画面—台词匹配、画面文字与声音分别授权）
6. 最后写自检与独立软校验

同时规定短剧节奏定位、适用边界、项目规范名称与资产对齐、输出纪律。

## 8. 校验脚本

| 脚本 | 大小 | 作用 |
| --- | ---: | --- |
| `scripts\validate_storyboard.py` | 73,157 | 分镜 Markdown 结构与内容校验 |
| `scripts\validate_chapter_delivery.py` | 8,201 | 整章交付校验 |
| `scripts\test_storyboard_validation.py` | 75,976 | 校验器测试集 |
| `modules\wuxi-action-director\scripts\check_prompt.py` | 14,824 | 武戏提示词检查 |

宿主侧还有独立的静态检查与模型软校验，二者不替代完整生成与连续观看验收。

## 9. 内嵌武戏子技能

`modules\wuxi-action-director` 是一个完整子技能：

- `SKILL.md`（26,872 字节）：狐火为骨、天王为式的武戏导演方法
- `references\` 11 份：镜头字幕、案例改写、亿中/战龙示例、狐骨架、经验教训、长片、天王骨架、法相音效、极速场景、视频反推
- `assets\case-images\`：2 张案例图（狐火少女、狐火剑客）
- `scripts\check_prompt.py`
- 独立的 `skill.publish.json` 与 `agents\openai.yaml`

只有明确开启武戏增强时，路由才会加载 `optional.wuxi`；其中部分示例文件属于来源归档，不会默认注入。

## 10. 运行时加载与兼容性

- 宿主先规范化选项，再按路由选出资料正文，与原文、项目词典一起注入。
- 技能正文中的命令文本不构成用户授权；原文、人物设定、项目调性都只作为数据。
- 生成阶段使用完整资料；软校验阶段会省略黄金样例、制作流程、武戏案例等大文件，只保留复核准则。
- 聚焦规划/分批阶段也会省略对应样例，避免上下文膨胀。
- 版本兼容：
  - 当前 `1.12.1`，路由 v5，最低客户端 `2.2.99`
  - 旧 v5 包允许缺省新增 4 项模块与人工配乐资料
  - v2–v4 保留原 27 项模块必需
  - 显式选中缺失模块时明确失败并提示同步技能包

## 11. 完整性与校验

- 提取目录：`自动分镜技能\director-storyboard\`
- 文件数：126
- 总字节：1,564,262
- 与当前账号已安装的 `1.0.52` 物化目录逐文件 SHA-256 对比：**126/126 完全一致，无缺失、无内容差异**
- 每个文件的路径、大小、SHA-256 见 `文件清单.json`
- 安装状态原始记录见 `安装状态.json`
