# 「自动分镜工作室」结构分析

分析对象：本机安装的 Electron 应用「可可写作」（包名 `characterarc`，版本 `2.3.8`）。
安装目录：`C:\Users\Holly\AppData\Local\Programs\characterarc`。
主代码包：`resources\app.asar`（82,310,383 字节），另有 `resources\app.asar.unpacked` 与 `resources\aifisher-canvas`。

> 说明：本次只读取安装目录、应用数据目录与 asar 内容，并复制到本工作区，未改动 Starmix 仓库。

## 1. 工作室在应用中的位置

「自动分镜工作室」不是独立窗口，而是章节编辑页 `ChapterStudioPage` 中的一个模式：

- 渲染层组件：`out/renderer/assets/ChapterStudioPage-B-DfNM-H.js`（2,489,642 字节）
- 样式：`out/renderer/assets/ChapterStudioPage-bonjGHuV.css`（190,414 字节）
- 判定条件：`splitMode === "automatic-storyboard" && !isDirector`
- 标题：`自动分镜工作室`
- 尺寸：`width: min(1120px, calc(100vw - 40px)); height: min(86vh, 840px)`
- 外层结构：`NModal` → `NSpin` → `.studio-shell` → `.studio-nav` + `.studio-columns`（`.studio-editor` 滚动区）+ 底部操作栏

生成编排也主要在这个渲染层 chunk 内完成；主进程负责 AI 流、技能注册/下载、存储与文件系统能力；技能正文作为外部 Skill 包加载。

## 2. 提取文件与职责

| 文件 | 大小 | 职责 |
| --- | ---: | --- |
| `renderer\ChapterStudioPage-B-DfNM-H.js` | 2,489,642 | 工作室 UI、配置项、聚焦分批生成、软校验/局部返修的编排 |
| `renderer\ChapterStudioPage-bonjGHuV.css` | 190,414 | 工作室弹窗、导航、分栏、区块、预设条、表格等样式 |
| `renderer\index-C0TSMiwh.js` | 2,071,870 | 应用级渲染逻辑，含同一套分镜选项规范化、分镜计划解析、校验和文档拼装逻辑 |
| `renderer\index-w7NEgQDF.css` | 61,964 | 应用级基础样式（工作室继承的主题变量与通用样式） |
| `main\index.js` | 6,396,661 | Electron 主进程：任务注册、AI 流、技能扫描、IPC、SQLite、看门狗 |
| `main\definition-CU93H6Tb.js` | 174,283 | 自动分镜的题材/模块清单、选项契约、路由校验、阶段校验、参考资料投影 |
| `main\cloud-skill-worker.js` | 7,769 | 云技能 zip 校验、解压、原子落盘、技能定义加载 |
| `preload\index.js` | 48,167 | `window.characterArc` IPC 桥 |
| `app-package.json` | 1,659 | 应用名称、版本与依赖清单 |

合计 9 个文件，11,442,429 字节。文件 SHA-256 见 `文件清单.json`。

## 3. 界面结构

### 3.1 顶部导航

`.studio-nav` 提供 5 个分区（`studioSections`）：

| 编号 | 导航标签 | 页面区块标题 | 区块副标题 | 右侧徽标 |
| --- | --- | --- | --- | --- |
| 01 | 任务规格 | 任务与规格 | 先确定本次要讲多长、处理多少集 | 本次生效 |
| 02 | 导演风格 | 核心导演风格 | 表演、摄影与情绪，各自独立调配 | 核心配方 |
| 03 | 题材角色 | 项目题材与角色 | 细化故事调性与人物的表演语汇 | 项目级 |
| 04 | 表现模块 | 专项表现模块库 | 只在原文命中相应剧情时使用 | 按剧情触发 |
| 05 | 合规引擎 | 合规与执行引擎 | 确认交付边界与生成方式 | 低频设置 |

导航按钮带 `nav-number` 与状态圆点；滚动区域通过 `updateActiveSection` 同步当前分区。

### 3.2 区块 0：导演风格预设

位于正式编号区块之前，标题「导演风格预设」，说明为「先选一套预设，再在下方微调作品载体、画幅、表演、运镜与表现模块。」：

- 内置预设条 `preset-strip`，按 `genre + style + wildCameraLevel + emotionImpactLevel + productionMedium + aspectRatio + audioPolicy ...` 匹配当前预设。
- 支持把当前组合保存为自定义预设（名称输入 + 保存/删除），存放在 `localStorage`。
- 预设只做一次性填充，之后仍可逐项微调。

### 3.3 区块 01：任务与规格

确定本次任务规模与输入形态，对应选项：

- 内容模式：`novel`（小说）/ `screenplay`（剧本）
- 台词模式（剧本模式）：`verbatim` / `adapted`
- 单段时长：`15` / `20` / `30` 秒
- 片段数量：正整数或 `unlimited`，默认 5
- 目标画幅：`auto` / `9:16` / `16:9`
- 作品载体：`auto` / `live-action` / `comic-3d` / `comic-2d`
- 补充要求输入框（最多 4,000 字，批量任务应用到每一集）

### 3.4 区块 02：核心导演风格

- 表演参考风格：`native` / `q-expression` / `abstract-performance` / `manic-performance`
- 运镜档位：`off` / `accent`（节拍爆发）/ `balanced`（张弛交替）/ `full`（全程狂野）
- 情绪冲击力度：`off` / `restrained`（写实强压）/ `extreme`（漫剧极端爆发）
- 声音策略：`no-bgm` / `editor-lyric-bgm` / `accent-beat` / `full-bgm`
- 切镜节奏：`classic` / `fast-cut`

表演、运镜、情绪三者独立组合；切镜节奏影响每段镜头数与单镜时长约束。

### 3.5 区块 03：项目题材与角色

- 题材（18 类 + `none`）
- 项目调性 `projectTone`（≤2,000 字）
- 角色表演配置：`{ characterId, performance }`（每人 ≤3,000 字，最多 100 人）
- 角色区可折叠（`charactersExpanded`）

### 3.6 区块 04：专项表现模块库

- 49 项模块，按分组展示，可筛选。
- 模块有推荐题材（`genres`）与提示（`hint`），推荐不等于自动启用。
- 依赖关系：`model-beat` 必须先选 `hero-moment`。
- `simple-costume` 是全局纪律模块，选中后会附加到每个片段，不占合批额度。
- 分组统计：
  - 镜头语言与空间表达：10
  - 情绪表达：1
  - 剧种专属大片模板（Seedance 视频提示词）：5
  - 沙雕爆款漫剧效果：3
  - 未分组：30

### 3.7 区块 05：合规与执行引擎

- 武戏增强 `wuxiEnabled`：只有技能包含完整武戏模块时才可用
- 内容审查 `contentReviewEnabled`
- 自动软校验 `storyboardAutoSoftCheckEnabled`
- 聚焦分批路由 `focusedRoutingEnabled`
- 引擎/技能信息可展开（`engineExpanded`）

### 3.8 底部操作栏

显示目标集数、画幅、作品载体等摘要；主按钮触发 `handleConfirm`，生成前统一做一次配置校验，校验通过后关闭弹窗并启动任务。

## 4. 配置数据模型

主进程 `definition-CU93H6Tb.js` 中的 `normalizeStoryboardOptions` 是唯一规范化入口；渲染层通过 `STORYBOARD_OPTIONS_CONTRACT` 与后台做版本一致性校验，不一致会提示「分镜界面与后台版本不同步」。

规范化后的选项对象：

```text
sourceMode        novel | screenplay
dialogueMode      verbatim | adapted
style             native | q-expression | abstract-performance | manic-performance
duration          15 | 20 | 30
segmentCount      正整数 | unlimited
wuxiEnabled       boolean
contentReviewEnabled boolean
wildCameraLevel   off | accent | balanced | full
emotionImpactLevel off | restrained | extreme
aspectRatio       auto | 9:16 | 16:9
productionMedium  auto | live-action | comic-3d | comic-2d
audioPolicy       no-bgm | editor-lyric-bgm | accent-beat | full-bgm
shotPacing        classic | fast-cut
focusedRoutingEnabled boolean
creative          { version: 1, genre, modules[], projectTone, characters[] }
```

镜头节奏约束（`getStoryboardShotPacingLimits`）：

| 时长 | 经典节奏镜头数 | 快剪镜头数 | 单镜时长 |
| --- | --- | --- | --- |
| 15 秒 | 5 | 5–10 | 经典 2–4 秒；快剪 1–4 秒，0.5 秒步进 |
| 20 秒 | 7 | 6–13 | 同上 |
| 30 秒 | 10 | 8–18 | 同上 |

## 5. 生成流水线

任务类型统一为 `short-drama-script-split`，执行形态由 `executionProfile` 决定。工作室默认走聚焦分批：

### 5.1 技能与路由准备

1. 从技能注册表解析 `director-storyboard-short-drama`（显示名「自动分镜」）。
2. 校验技能状态、版本、`wuxiIntegrationVersion` 与是否具备完整武戏模块。
3. 读取技能根目录的 `storyboard-routing.json` 并校验：
   - 配置 ≤128 KB，路由文件总数 ≤200
   - 模块 ID 必须是当前客户端支持项
   - 题材/模块路径必须为 `references/genres/<id>.md`、`references/modules/<id>.md`
   - 各维度资料不得互相重叠
4. 根据本次选项选出 `common + 一个 source + 一个 performance + 运镜/情绪/画幅/载体/声音` 等资料，按需读取题材与模块。

### 5.2 执行形态选择

| 执行形态 | 触发条件 |
| --- | --- |
| `storyboard-focused-batched-v1` | 默认聚焦分批路由；简单单模块章节可走 `simple-single-shot-fast-path` 直通单次生成 |
| `skill-native` | 武戏增强、剧本输入、或内置自动分镜技能等需要技能原生整稿 |
| `storyboard-dual-deliverable` | 其他双交付分镜形态（非工作室默认） |

### 5.3 阶段 1：聚焦规划（plan）

- `scriptSplitPhase = storyboard-focused-plan`
- 模型输出规划 Markdown + `<!-- XS_STORYBOARD_PLAN_JSON ... -->`
- 解析并校验：
  - 视频段 `segments[]`（编号、标题、模块、是否武戏）
  - 台词账本 `dialogueLedger[]`（`D01` 格式、原文、字数）
  - 自动分批 `batches[]`（按模块相似度合批）
  - 每批最多 2 个视频段；重模块每批最多 2 项；非全局模块每批最多 3 项；独占专项必须单段
- 规划失败时带着校验错误重试同一阶段。
- 落检查点：
  `> ⚠️ 拆分生成中：自动分镜聚焦分段已完成 x/y 段...`

### 5.4 阶段 2：逐批生成（batch）

- `scriptSplitPhase = storyboard-focused-batch`
- 每批上下文携带：
  - `scriptSplitFocusedBatchScope`
  - `scriptSplitFocusedPlanMarkdown`
  - `scriptSplitFocusedCompletedDigest`
  - `scriptSplitFocusedPreviousTail`
- 生成后按视频编号提取与校验；非最后一批持续写检查点，最后一批提取 `## 自检`。
- 全部完成后拼装为一份文档：规划 + 各视频块 + 自检。

### 5.5 保存

- 文档标题：`自动分镜稿 · <时长>秒`
- 作为章节并行文档保存，附带：
  - `storyboardDuration`
  - `storyboardOptions`
  - `storyboardSegmentPlans`
  - `storyboardSoftCheck`
- 中途失败会保存「未完成」恢复稿，避免已生成正文丢失。

### 5.6 软校验与局部返修

独立的流式任务，仍使用 `short-drama-script-split`，但阶段变为：

- `storyboard-soft-<phase>`：静态检查 + 模型语义复核
- 复核维度：`structure`、`source`、`continuity`、`emotion`、`modules`
- 单条问题局部返修：只替换证据明确的小片段
- 整段返修：`storyboard-segment-repair`，携带该视频段、问题列表、前后衔接
- 报告写入 `storyboardSoftCheck`，并用内容哈希防止覆盖用户修改
- 有超时与取消机制（`storyboard-soft-check-timeout`）

### 5.7 注入画布

生成完成后可点击「将本集自动分镜按视频编号注入可可画布」：

- 校验不存在进行中的拆分或未完成检查点
- 打开 `resources\aifisher-canvas` 画布应用
- 按视频编号注入分镜

## 6. 主进程与技能生命周期

### 6.1 技能注册表

`scanSkillsFromDisk` 合并三类技能，后加载者覆盖同 ID：

1. 内置：`<app>\resources\skills`
2. 云技能：账号下已 `ready` 的 `materializedDir`
3. 项目技能：`<userData>\project-skills\<projectId | _shared>`

「自动分镜」属于云技能，当前账号状态：

- `skillId`: `director-storyboard-short-drama`
- 安装版本：`1.0.52`
- 内容版本：`1.12.1`
- 校验和：`2efb8b67...27931`
- 状态：`ready`
- 物化目录：`C:\可可写作数据\cloud-skills\accounts\<accountHash>\materialized\director-storyboard-short-drama\1.0.52-2efb8b67...`

### 6.2 云技能下载与落盘（cloud-skill-worker）

- 只接受 zip，校验 CRC32
- 最多 500 个文件、解压后 ≤50 MB
- 拒绝绝对路径、`..`、盘符、符号链接
- 根目录必须存在 `SKILL.md`
- SHA-256 必须与状态记录一致
- 先写临时目录，再原子替换；失败回滚备份
- 成功后由 `loadSkillDefinitionFromDirectory` 读取技能定义并构建受控上下文

### 6.3 提示词资料投影

为防止示例挤占上下文，主进程会对技能资料做投影：

- 复核阶段省略黄金样例、制作流程、武戏案例等大文件
- 聚焦规划/分批阶段也会省略对应样例
- 只向模型注入本次选项命中的资料，不递归加载未选内容

### 6.4 应用数据目录

`app.setName("可可写作")` 后，用户数据优先放在安装盘根目录：

- 首选：`C:\可可写作数据`
- 回退：`%APPDATA%\可可写作`
- 目录内包含 `data\workspace.db`、`cloud-skills\`、`project-skills\`、`jimeng-local\` 等

## 7. 关键结构结论

1. **工作室是渲染层主导的功能**：UI、选项、聚焦分批循环、检查点、软校验返修都在 `ChapterStudioPage` chunk 内；主进程提供 AI 流、技能与存储能力。
2. **配置被严格枚举化**：题材 18 类、模块 49 项、六个独立维度 + 四项基础选择，主进程统一规范化并校验，渲染层与主进程通过选项契约版本互锁。
3. **生成采用「先规划、再按模块相似度分批」的两阶段结构**，避免整集一次性输出导致上下文过载；每批最多 2 段，重专项受限。
4. **技能内容是外置的**：工作室本身不硬编码分镜写作规则，而是加载 `director-storyboard` 技能，并通过 `storyboard-routing.json` 做按选项隔离加载。
5. **交付后置校验**：生成与复核分离，复核只做有证据的局部修正，不整稿重做；报告与内容哈希绑定，避免覆盖用户编辑。
6. **与画布联动**：自动分镜最终可按视频编号注入 `aifisher-canvas`，形成「小说/剧本 → 分镜 → 画布生产」的链路。
