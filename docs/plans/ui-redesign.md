# 界面全面重制方案：把视觉与动效语言落到产品

状态：已实施（Phase 0–8 分阶段提交，未推送；§8 分歧按推荐值定案）
依据：[`agent-rules/ui-design-spec.md`](../../agent-rules/ui-design-spec.md)（下称「规范」）、[`AGENTS.md`](../../AGENTS.md) 准则 2「界面克制，布局先批」

---

## 0. 读法与边界

这份方案回答四件事：**现在长什么样、要改成什么样、动效落在哪、怎么证明改对了**。

不变的部分：

- 信息架构、页面数量、入口位置、数据含义、文案，一律不动。
- 深色是唯一主题；不恢复浅色，不做主题切换。
- 新增色值只允许从规范 §1 的 token 派生（`color-mix`），不出现第二套色板。
- 单屏只服务一个决定；新增页面、面板、入口或改动布局，先按 §10 单条批准（准则 2）。
- 动效只表达状态：没有状态的元素不加动画；不做装饰性循环动画（光晕是唯一例外，且只限 3 处）。

本方案中的「需批」标记表示：该条改变入口或交互形态，必须先批准再写代码。

---

## 1. 设计语言基线（重制前先钉死）

### 1.1 表面与文字

| 用途 | token | 落在哪些件 |
|---|---|---|
| 页面底 | `--bg-base` | body、主区、侧栏 |
| 凹陷底 | `--bg-sunken` | 输入框、代码块、稿纸、画布舞台底 |
| 卡片 | `--bg-raised` | 面板、项目卡、shotcard、节点卡、弹窗 |
| 次级面 | `--bg-overlay` | 内嵌区块、悬停行、标签、tab 选中底 |
| 最高面 | `--bg-elevated` | 浮层、Popover、胶囊面板、Lightbox 控制条 |
| 遮罩 | `--scrim` | `.overlay`、灯箱背板 |
| 正文 / 次要 / 辅助 / 禁用 | `--ink` / `--ink-2` / `--ink-3` / `--ink-disabled` | 四阶文本；辅助文字不得低于 `--ink-3` |
| 描边 / 强描边 | `--line` / `--line-strong` | 分隔线、卡片边、选中描边 |
| 强调 | `--accent` / `--accent-strong` / `--on-accent` | 主操作、选中、焦点环 |
| 语义 | `--ok` / `--warn` / `--danger` + 各自 `*-soft` | 状态徽标、警告行、失败块 |

规则：**层级靠表面阶梯，不靠阴影堆叠**。现有阴影统一降为 `rgba(8,6,10,·)` 的弱投影，只用于浮层分离。

### 1.2 动效 token（以规范 §8 为准，落地时只引用变量）

| token | 语义 | 允许用在哪 |
|---|---|---|
| `--dur-instant` | 按下、勾选、1px 位移 | 按钮按压、checkbox、悬停描边 |
| `--dur-quick` | 退场 | 浮层关闭、Toast 消失 |
| `--dur-base` | 常规进出场 | 面板展开、tab 指示器、列表项 |
| `--dur-morph` | 胶囊展开 | 触发按钮 → 胶囊面板 |
| `--dur-morph-out` | 胶囊收拢 | 胶囊 → 按钮 |
| `--ease-standard` | 常规缓动 | 所有 base 级 |
| `--ease-fluid` | 流体缓动 | 形变专用 |
| `--ease-exit` | 退场缓动 | quick 级退场 |

现状：`styles.css` 只有侧栏局部 `--rail-dur / --rail-ease`；Phase 0 把它们映射到上表，不再出现裸毫秒。

### 1.3 焦点与可访问性

- 焦点环统一为 2px `--accent` + 2px offset，不再各组件自写颜色。
- 所有浮层：`role` 正确、Esc 关闭、焦点落入并在关闭后回到触发元素。
- 长任务（拆镜、生图、视频）关闭任何面板都**不取消任务**；任务页始终可达。
- `prefers-reduced-motion: reduce`：形变退化为 120ms 淡入淡出，光晕静止，旋转与呼吸停止。

### 1.4 z-index 目标表（现状有冲突，Phase 0 统一）

| 层 | 现值 | 目标 |
|---|---|---|
| 侧栏 | — | 10 |
| 顶栏 | 20 | 20 |
| 页内吸顶/工具条 | — | 25 |
| 遮罩 `.overlay` | 30 | 30 |
| 弹窗 `.dialog` | 继承 30 | 35 |
| Toast | 40 | 40 |
| 胶囊面板（页内触发） | — | 34；在弹窗内触发则跟随弹窗层 +1（始终低于 Toast） |
| Popover / 菜单 / 下拉 | 60（与灯箱同值） | 50 |
| Lightbox | 60 | 70 |
| 画布窗口：右键菜单 / 编辑器 / Popover / 预览 | 40 / NodeToolbar / — / 100 | 30 / 20 / 50 / 100 |

---

## 2. 全屏盘点与逐屏方案

每屏按「区域 → 现状 → 重制动作 → 动效归属 → 验证」写。动效只写落点，参数在 §3。

### 2.1 全局骨架

**范围**：`components/Rail.tsx`、`App.tsx` 顶栏、`components/LlmStreamMonitor.tsx`、`.toast`。

区域与状态：

- 侧栏：logo、项目块（名称/集数/镜数）、生产组（文/图/镜/画）、导航组（创作画布/项目/工作台）、任务、设置；展开 232px / 收起 64px；当前页、悬停、禁用、收起态 tooltip。
- 顶栏：面包屑（项目 / 页面 · 集）、右侧 LLM 监控、当前集下拉、页面级按钮（导入小说等）；滚动时吸顶。
- Toast：单条、底部居中、3.2–3.5s 自动消失。
- LLM 监控：顶栏按钮 → `.llmmon__pop`（绝对定位），流式时按钮上有脉冲点。

重制动作：

1. 侧栏：当前项 = `--accent-soft` 底 + 3px `--accent` 左条 + `--ink` 字；悬停 = `--bg-overlay`；禁用 = `--ink-disabled`，无 hover；收起态只留图标 + tooltip。宽度动画沿用现状，时长改用 `--dur-base`。
2. 顶栏：底 = 82% `--bg-base` + blur，底边 `--line`；面包屑分隔符由 `--line-strong` 改为 `--ink-3`（现状对比度不足）。**顶栏必须 `position: relative` + `z-index: 20`**，确保 LLM 面板不被页面内容盖住。
3. Toast：底 `--bg-elevated`、边 `--line-strong`、字 `--ink`；成功/警告/失败只用左侧 3px 语义条与图标，不给整块上色；同一时刻只保留一条。
4. LLM 监控 → **第一个胶囊形变试点（需批）**：触发按钮形变为面板，内容、数据来源、轮询逻辑不变；流式中按钮保留脉冲点，面板内输出 `aria-live="polite"`。

动效归属：LLM 监控 = 胶囊形变；侧栏 = base 级宽度/颜色；Toast = quick 进出；无光晕。

验证：`runRailAnimQa`（含收起/展开与 reduced-motion）、LLM 流式监控流程手测、三态截图。

### 2.2 首页 · 剧目表

**范围**：`features/project/renderer/ProjectsView.tsx`（无弹窗，全部就地编辑）。

区域与状态：

- 首页外壳：不显示左侧栏与工作区顶栏，只保留轻量 `HomeBar`（品牌 + 更多）。
- 「更多」菜单：刷新列表 / 工作台 / 任务 / 设置 / 外观（跟随系统 / 浅色 / 深色）。
- 页头：标题「剧目表」+ 计数说明；非空时标题右侧放唯一的「＋ 新建项目」。
- 新建表单：只填名称。
- 剧目卡：显示项目名、编辑时间；点整张卡进入；改名 / 删除在悬停或键盘聚焦时浮出，窄屏常驻；卡片内展开改名面板、删除确认面板。
- 空态：标题「第一个项目」，一句说明 + 摊开的表单，不出现第二个新建入口。

重制动作：

1. 首页从「侧栏 + 顶栏 + 列表」改成「轻顶栏 + 卡片剧目表」，全局入口收进更多菜单。
2. 卡片用 `--bg-raised` + `--line`；悬停 `--bg-overlay` + `--line-strong`；不再显示集数 / 资产 / 规格 chip / “当前”标签。
3. 卡内展开面板：底 `--bg-base`（与卡面区分）、顶边 `--line`，入 `--dur-base`；同一卡同时只展开一个面板。
4. 删除确认面板：`--danger-soft` 底 + `--danger` 文案，主按钮为危险样式；不改成遮罩弹窗。
5. 空态：一句说明 + 唯一表单。

动效归属：无胶囊、无光晕；只做 base 级面板展开与卡面悬停。

验证：`runProjectQa`；`runRailAnimQa` 先在首页确认无侧栏，再进项目验证侧栏结构与开合；键盘：Tab 能走到卡片与卡内两个操作，Enter / Space 进入项目，Esc 收起展开面板。

### 2.3 导入小说（浮层）

**范围**：`features/project/renderer/ImportView.tsx`（`.overlay` + `.sheet`）。

区域与状态：

- 头部：标题 + 关闭。
- 左栏：选择文件、文件名、字数、全文 textarea。
- 右栏两态：未解析（空提示）→ 已识别章节列表（顶部一行新增/覆盖/删除汇总，只有覆盖或删除时才追加风险警告）。
- 底部主按钮：解析文本 → 确认导入（解析完即时汇总，不再单独预览）；`busy` 分 parse / apply。

重制动作：

1. `.sheet` = `--bg-raised`，左右两栏之间 `--line`；头部与底部固定，body 滚动。
2. 左栏 textarea 用 `--bg-sunken` + `--line`，聚焦 `--accent` 环；字数与文件名用 `--ink-3`。
3. 右栏：章节行 = 序号（`--ink-3`）+ 标题（`--ink`）+ 字数；计划行按动作上语义色：新增 `--ok`、覆盖 `--accent`、删除 `--danger`；「手工改动」用 `--warn` 徽标；警告段落用 `--warn` 文案 + `--warn-soft` 底。
4. 主按钮：`busy` 时禁用并显示对应文案（解析中/预览中/导入中），**不做胶囊形变**——它承接的是长列表与确认，不是加载面板。
5. 关闭确认：有未应用内容时，关闭仍直接退出（现状）；不新增打断。

动效归属：无胶囊、无光晕；sheet 进出用 base。

验证：`runImportQa`（parse 与 apply 两条）、`test:import-electron`；确认 Esc 关闭、焦点在 textarea。

### 2.4 文 · 剧本

**范围**：`features/script/renderer/ScriptView.tsx`。

区域与状态：

- 页头：返回、集信息、导入入口、设置入口。
- tab：原文 / 剧本稿；有稿时默认剧本稿。
- 编辑区：阅读宽度、保存状态（已保存/有未保存修改）、保存按钮。
- 转换：进度（已生成字数）、耗时、取消？、确认重写（`confirmRecast`）。
- 统计：对白字数、建议段数、容量提示。
- 空态与错误。

重制动作：

1. 页头只保留一个主操作：保存（或「转换剧本稿」当还没有稿时）。
2. tab 改为分段控件（`--bg-overlay` 底 + `--accent` 选中），切换用 base 级指示器。
3. 稿纸：`--bg-sunken` 底、正文 `--ink`、行宽限制在 68–76 字符；标题/正文层级只靠字号字重，不上色。
4. 保存状态：`--ink-3` 静态文字；保存中禁用并显示「保存中…」；成功后短暂显示 `--ok` 勾选（1.6s 回落），不弹 Toast。
5. 转换中：进度条用 `--accent`，文字用 `--ink-2`；`confirmRecast` 保留遮罩弹窗（会覆盖已有稿，属打断型确认）。
6. 统计与容量提示：`--ink-3`，超容量时 `--warn`。

动效归属：无胶囊、无光晕；只做 tab 与保存状态的微动效。

验证：`runScriptQa`、`runScreenplayQa`；长文滚动与 1024×700 下阅读宽度。

### 2.5 图 · 资产（核心屏，morph + glow 试点）

**范围**：`features/asset/renderer/AssetWorkspace.tsx`、`generate/renderer/AssetStyleEditor.tsx`、`extract/renderer/AssetExtractionDialog.tsx`、`generate/renderer/AssetPromptDraftDialog.tsx`、`renderer/Lightbox.tsx`。

区域与状态：

- 顶部统计 `.assetstats`；错误与提示条。
- `.assetbars`：全局风格折叠块 `.assetstyle`、分镜缺失资产 `.assetmissing`（可多选、定向提取）。
- 主体三栏：左 `.assetlist`（`assetlist__scroll` 内按类型分组、缩略卡、群像角标、剧本已变圆点；底部固定 `.assetrail--inlist` 当前造型参考图网格 + 「✦ 预览 / 生成」`.thumb--gen` + 上传 + 删除）→ 中 `.assetdetail`（`assethead` 名称/类型/群像/锁定/剧本已变/删除；`.versionbar` 造型胶囊 + 新增；`.assetstagewrap` 内 `.assetstage` 主图台 + 缺失态 + 徽标 + 工具；`.assetrailbar` 张数 + `.assetimage__mode` 生图模式切换）→ 右 `.detail__side`（收起态 `.detailrail` 五图标入口，点开后在原位展开 `.assetpanel` 折叠面板）。
- 对话框：提取确认（覆盖/保留勾选）、视觉细节（证据、同类、建议）、提示词预览。
- 灯箱：大图/对比。
- 原生 `window.confirm` 三处：删造型、删资产、删参考图（**现状破坏深色一致性，必须替换**）。

重制动作：

1. **主图台光晕**：`.assetstage` 外框启用动态弥散光晕（§3.2），仅装饰；`风格待核对 / 文字已变` 等状态仍用徽标与 `--warn` 文案，不把语义塞进光晕。
2. **生图/预览胶囊（需批）**：`.thumb--gen` 在 `busy==='gen'` / `'preview'` 时由按钮形变为胶囊面板，承接阶段文案、已用时、取消；完成后回到按钮并显示结果徽标。现有「准备预览…」与「生成中…」两种文案保留。
3. **预览设定板/单人像/群像（需批）**：从居中 `.dialog--asset-preview` 改为从触发按钮形变的预览胶囊：实际提交提示词（只读）、风格摘要、画幅说明、确认生成/返回；确认后接生图胶囊。信息量大，若批准时认为胶囊承载不下，降级为右侧宽面板（见 §10-2）。
4. **视觉细节对话框**：信息密度高（证据、同类对照、多条建议），保留为宽面板，但改为右侧抽屉式（从图像侧滑出），统一表面、描边、进出场；不塞进胶囊。
5. **提取对话框**：覆盖式提取涉及保留勾选，属打断型确认，保留遮罩弹窗；未勾选资产必须清空的既有约束不变。
6. **删除确认**：三处 `window.confirm` 全部替换为同一套确认弹窗（`--bg-elevated`、危险主按钮、Esc/遮罩关闭），文案原样保留。
7. 资产列表卡：封面 `--bg-sunken`、名称 `--ink`、元信息 `--ink-3`、选中 `--accent-soft` + `--accent` 左边；群像角标用 `--accent-soft`，剧本已变圆点用 `--warn`。
8. 右侧折叠面板：标题条 `--bg-overlay`，展开体 `--bg-raised`，脏标记 `--warn`；同一时间可多开（现状），保留。
9. 灯箱：`--scrim` 更深一档（近 `--bg-sunken` 94%），控制条 `--bg-elevated`，图片边框 `--line-strong`；不改结构。

动效归属：胶囊 = 生图、预览、确认生成；光晕 = 主图台；其余为 base 级面板与悬停。

验证：`runImageGenQa`、`runPromptRegenQa`、`runAssetBriefQa`、`runExtractQa`；`test:asset-ui` 基线已坏，Phase 0 先修或改用进程内 QA + 截图；三处删除确认手测。

### 2.6 镜 · 分镜（长任务屏）

**范围**：`features/split/renderer/ShotsView.tsx`、`SplitDialog.tsx`（plan → run → review）、`SplitRunPanel.tsx`、`SplitFactEditor.tsx`、`AssetBindDialog.tsx`、`SplitPriorContext.tsx`。

区域与状态：

- 页头：集选择、镜头数、批量操作、自动拆分入口。
- tab：段落时长快捷选择。
- 左侧 `.seglist`：段序号、标题、时长、状态、分镜已改徽标、缺失资产数。
- 右侧编辑：段标题、时长、事实复核（`.splitfacts__review` + `.splitfacts`）、模式摘要、缺失资产、承接/转出、武戏/音景/配乐折叠、`.shotcard` 列表（景别/运镜/光线/情绪/动作/对白/音效/@资产）。
- 自动拆分配置：来源快照、范围/时长、对白模式、表演模式、事实确认。
- 运行：`.splitrun` 阶段时间线、统计、进度条、规划中、逐段格、实时输出、取消、关窗提示。
- 复核：逐段草稿、单段重试、写回。
- 错误：`.spliterror`（网关超时/通用）。

重制动作：

1. **运行面板光晕**：`.splitrun` 外框启用光晕，任务结束后停止；失败/不合格仍用 `--danger` / `--warn` 表达。
2. **「开始拆分」→ 运行态（需批，两选一）**：
   - A. 配置对话框保留，确认后由按钮形变为运行胶囊（宽面板），承接 `.splitrun` 全部内容与取消；复核阶段回到遮罩弹窗。
   - B. 配置与运行都保留在现有对话框中，只做表面与状态重制 + 光晕，不做形变。
   - 推荐 A，理由：规范明确「加载状态由触发按钮形变承接」；但运行面板有实时日志与取消，信息密度高，需你拍板。
3. 分镜卡：`--bg-raised` + `--line`，失败 `--danger` 左边、不合格 `--warn` 左边；字段标签 `--ink-3`、值 `--ink`；@资产 chip 用 `--bg-overlay`。
4. 左侧段列表：选中 `--accent-soft` + `--accent` 左条；「分镜已改」用 `--warn` 徽标；缺失资产数用 `--danger`。
5. 事实复核块：`--bg-sunken` 底，左缘 3px `--line-strong`；引用文字 `--ink-2`。
6. 错误块：`--danger-soft` 底 + `--danger` 标题 + `--ink-2` 说明；错误码 `--ink-3`。
7. 关窗提示与取消放在运行面板底部固定区，不随日志滚动。

动效归属：光晕 = 运行面板；胶囊 = 开始拆分（若选 A）；节点/段落格只做状态色与进度。

验证：`runSplitQa`（含 run/review）、`runSplitModesQa`、`runSplitEmptyQa`、`runSplitSetsQa`、`runShotsQa`、`runShotsBindQa`、`runShotsExportQa`、`runTasksQa`；重点回归「关窗不中断」。

### 2.7 画 · 成片

**范围**：`features/compose/renderer/CanvasView.tsx`、`renderer/Lightbox.tsx`。

区域与状态：

- 页头：集、镜头数、整集批量入口。
- 左侧 `.seglist`：段状态、分镜已改。
- 主区：`.canvas__head`（段名/元信息/生成或取消/删除）、参考图区（资产缺口、分组、已暂不绑定、复核警告）、队列、`.canvas__player`（`.canvas__stage` 视频/空态/加载）、`.playerbar`、`.canvas__takes` 版本列表。
- 弹窗：单段生成确认、批量生成确认（参考图核对）、工作流查看。
- Toast、灯箱。

重制动作：

1. **成片台光晕**：`.canvas__stage` 外框启用；无片时降为静态 `--line` 描边，不空转。
2. **生成/重新生成/取消（需批）**：按钮在提交后形变为生成胶囊：阶段（排队/生成中）、已用时、取消；判空态 `.canvas__empty` 里的「生成中」文案并入胶囊，舞台只保留占位。
3. 参考图区：缺口列表 `--warn`，暂不绑定 `--ink-2`，复核警告 `--warn-soft` 底；参考卡片 `--bg-raised`，缺图占位 `--bg-sunken`。
4. 版本列表 `.canvas__take`：当前版本 `--accent-soft` + `--accent` 左条；空态 `--ink-3`。
5. 三个弹窗统一：`--bg-raised` + `--line-strong`，头/身/脚分区；批量确认里「参考图不对」用 `--warn`；确认按钮保持主操作唯一。
6. 播放条：底 `--bg-elevated`，只保留播放、进度、音量/全屏；图标色 `--ink-2`，悬停 `--ink`。

动效归属：光晕 = 成片台；胶囊 = 生成/重新生成；确认弹窗不做形变。

验证：`runCanvasQa`（generate/cancel 两种）、`runCanvasEmptyQa`、`runVideoPlayQa`、`runVideoStallQa`、`runVideoFramesQa`。

### 2.8 任务页

**范围**：`renderer/src/views/TasksView.tsx`。

区域与状态：

- 页头。
- 任务行：类型（拆镜/视频/定妆图）、状态（排队/进行中/已完成/失败/已取消）、进度、时间、错误摘要、操作（查看结果 → 打开 SplitDialog 复核、取消、去对应页面）。
- 空态、错误、Toast。

重制动作：

1. 状态徽标：进行中 `--accent`（脉冲点），已完成 `--ok`，失败 `--danger`，排队 `--ink-3`，取消 `--ink-3`。
2. 进度条统一 `--accent` 2px，底 `--line`；只在运行中轮询（现状 2s）不动。
3. 行：`--bg-raised` + `--line`，悬停 `--bg-overlay`；错误摘要 `--ink-2`，过长截断。
4. 操作层级：每行只留一个主操作（查看结果/取消，二选一）。
5. 无胶囊、无光晕。

验证：`runTasksQa`；失败任务、取消任务、从任务页进入三个目的页。

### 2.9 工作台 · 技能

**范围**：`renderer/src/views/StudioView.tsx`。

区域与状态：

- 页头 + 副标题。
- 左树：按任务分组、技能项、当前项、覆盖内置圆点。
- 右编辑：技能名/元信息/操作（启用/恢复内置）、文件导航、编辑区、变量统计（未知变量告警）、保存状态。
- 未保存切换拦截（`pendingFile`）、Toast、错误。

重制动作：

1. 树：选中 `--accent-soft` + `--accent` 左条；覆盖内置圆点 `--accent`；分组标题 `--ink-3`。
2. 编辑区：`--bg-sunken` + 等宽字体，行高与内边距保持；文件导航用 tab 式分段控件。
3. 未知变量告警：`--warn` 文案 + `--warn-soft` 底；变量统计 chip 用 `--bg-overlay`。
4. 保存/启用：按钮 loading 文案，成功短暂 `--ok` 状态；切换技能拦截用轻量确认浮层（现有状态，保留）。
5. 无胶囊、无光晕。

验证：`runStudioQa`、`runH3SkillQa`、`runWuxiQa`；未保存切换、未知变量、恢复内置。

### 2.10 设置

**范围**：`renderer/src/views/SettingsView.tsx`、`LocalModelPane.tsx`、`UpdatePane.tsx`、`components/ProviderEditDialog.tsx`、`ProviderPresetDialog.tsx`。

页面：配置中心（5 张入口卡）→ 模型服务 / 本地模型 / 视频工作流 / 通用 / 关于（更新面板在「关于」页）。

区域与状态：

- 配置中心：入口卡（标题 + 数量/版本）。
- 模型服务：三组（语言/图像/视频）、当前视频服务下拉、服务行（名称/来源/Key/连接/测试连接/编辑）、`+ 添加` 受预设可用性约束、空态提示。
- 用途绑定：任务 → 服务下拉 + 保存。
- 本地模型：Ollama/ComfyUI 地址、连接测试、结果。
- 更新：检查更新、下载、安装、进度、发布说明、LAN 分发状态与地址。
- 通用/关于：表单与版本信息。
- 对话框：新增（预设选择 + 名称 + Key）、编辑（名称/Key/ComfyUI 地址）。
- 配置警告条。

重制动作：

1. 入口卡：`--bg-raised`，悬停 `--bg-overlay` + `--line-strong`；标题 `--ink`、meta `--ink-3`；单卡单入口。
2. 服务卡：`--bg-raised` + `--line`；服务名 `--ink`，来源与地址 `--ink-3`；Key 掩码；测试中按钮 loading；**测试结果胶囊（需批）**：从「测试连接」按钮形变为单行结果胶囊（成功 `--ok` / 失败 `--danger` + 延迟），不再行内跳变。
3. **检查更新胶囊（需批）**：`检查更新` 按钮形变为更新胶囊（版本、体积、进度、暂停/继续）；下载中允许收拢但顶栏保留状态点；安装确认仍用弹窗。
4. 配置警告条：`--warn-soft` 底 + `--warn` 文案；错误 `--danger-soft`。
5. 新增/编辑对话框：保留（配置型，不属加载/展示）；统一表面与字段层级，Key 输入独立一行。
6. 表单：输入/下拉统一 `--bg-sunken` + `--line`，聚焦 `--accent`；禁用 `--ink-disabled`；危险操作（移除服务）用 `--danger`。
7. 无光晕。

验证：`runSettingsTabQa`（逐个 tab）、`runSettingsAddQa`、`runUpdateQa`、`runComfyQa`、`runComfyRealQa`（若渠道可用）、`runConfigQa`。

### 2.11 创作画布（独立窗口）

**范围**：`features/creation-canvas/renderer/**`。

区域与状态：

- `CanvasHeader`：项目/画布名、保存状态徽标、运行中任务数、节点/连线数、自动布局、适应画布。
- 画布：点阵背景、缩放滑杆、MiniMap、连线、空白右键菜单。
- 节点四种：图像 / 视频 / 资产图 / 本地图；状态：默认、悬停、选中、运行中、成功、失败、缺参考。
- 节点内：标题输入、预览区（空/图/视频）、提示词、生成/取消/重跑按钮、删除、参数图标栏。
- `NodeEditorPanel`（节点下方浮层）：标题、提示词、H3 提示词动作、生成、参数栏。
- 6 个 Popover：时长、选项、服务与模型、参考输入、运行历史、保存。
- `NodePreview`：全屏放大/播放（z-100）。
- 原生 `window.confirm` 两处：自动布局、带参考图生成确认。

重制动作：

1. 头部与主窗口统一：`--bg-base` 82% + blur + `--line` 底边；保存状态用 `--ink-3` / `--warn`；运行数 `--accent`。
2. 节点卡：`--bg-raised` + `--line`；**类型色只用于 1px 边框、图标与手柄**（图像 `--ok` 同色相、视频紫、资产图 accent、本地图蓝），不铺满卡片。
3. 节点状态：
   - 默认：`--line`；
   - 悬停：`--line-strong`；
   - 选中：2px `--accent` 外环（不再用 `--muted-foreground`）；
   - 运行中：沿用 conic 旋转边，但改为 `--accent` + 1.5px，去掉 `animate-ping` 的大圆点；文案在节点内；
   - 成功：1.2s `--ok` 边后回落；
   - 失败：`--danger` 边常驻，配 `ImageOff` 图标与错误摘要；
   - 缺参考：虚线 `--line-strong` 底。
4. 状态指示器硬编码 `emerald-600` / `red-400` 全部替换为 `--ok` / `--danger`；`NodeStatusIndicator` 的 CSS 内联 keyframes 移到 `canvas-window.css`。
5. 参数 Popover：`--bg-elevated` + `--line-strong`，进出 base；不再各自写宽高之外的样式。
6. `NodePreview`：遮罩 `--scrim`，控制条 `--bg-elevated`，与主窗口灯箱一致。
7. 两处原生确认替换为窗口内轻量确认浮层（`--bg-elevated` + `--danger`/`--accent` 主按钮）。
8. 不在节点上加光晕；不做跨节点胶囊形变（§10 未定稿）。节点生成进度落在节点内。

验证：`runCanvasH3Qa`、`runCanvasBriefQa`；窗口最小尺寸 1024×700；六种节点状态逐一截图；Popover 键盘焦点。

### 2.12 浮层与弹窗总表

| 浮层 | 类型 | 处置 | 表面 | 动效 | 焦点/关闭 |
|---|---|---|---|---|---|
| `.dialog`（拆镜复核、生成确认、批量确认、工作流、删除确认、重写确认、Provider 新增/编辑、资产提取） | 打断型确认/配置 | 保留 | `--bg-raised` + `--line-strong` | base 进 / quick 出 | 焦点入首操作，Esc 关闭，关闭回触发 |
| `.sheet`（导入） | 大浮层 | 保留 | `--bg-raised` | base | Esc 关闭 |
| `.overlay` / `.scrim` | 遮罩 | 统一 | `--scrim` | quick | 点遮罩关闭（确认型除外） |
| `.lightbox`（资产、成片） | 沉浸查看 | 保留 | 近实心 `--bg-sunken` | quick | Esc、点背板 |
| `.llmmon__pop` | 展示浮层 | 改胶囊形变（需批） | `--bg-elevated` | morph | Esc、点外部 |
| 生图/预览/拆分运行/生成视频/测试连接/检查更新 | 加载/展示 | 改胶囊形变（需批） | `--bg-elevated` | morph | 显式关闭；长任务不取消 |
| 原生 `window.confirm` × 5 | 系统弹窗 | 全部替换 | 同 `.dialog` | base | 同确认弹窗 |
| 画布 6 个 Popover | 参数/历史 | 保留 | `--bg-elevated` | base | Radix 默认 + Esc |
| 画布 `NodePreview` | 沉浸查看 | 保留 | `--scrim` + `--bg-elevated` 条 | quick | Esc、点背板 |
| Toast | 轻提示 | 保留 | `--bg-elevated` | quick | 自动消失 |

---

## 3. 动效语言落点（精确到组件与状态）

### 3.1 流体胶囊形变

**唯一宿主**：触发按钮自身。禁止用居中遮罩承接加载/展示（规范 §5）。

状态机：

```
idle → pressed(instant) → morphing(dur-morph, ease-fluid)
     → open(内容 160ms 淡入，延迟 200ms)
     → morphing-out(dur-morph-out, ease-fluid) → idle
```

- 几何：按钮圆角 `999px` → 面板 `20px`；宽高、位置同步插值；锚点保持触发按钮的角。
- 内容：先形后字；内容到达晚于形变时，面板先显示骨架，数据到后 120ms 淡入。
- 单屏单胶囊：同一屏只允许一个；新触发先收拢旧胶囊。
- 关闭语义：展示型点外部可关；加载型必须显式关闭，且**关闭不取消任务**。
- 结果处理：任务结束时若胶囊已收拢，用按钮徽标 + Toast（仅一次）提示，不强制弹回。
- 减弱动效：跳过几何，120ms 交叉淡入淡出。

**实现依据**：动效原型 `C:/Users/Holly/Documents/Trae-CN/temp_20261130_01/starmix-motion-lab.html` 已获认可，以上参数与手感以它为准：用 `top/left/width/height` + `border-radius` 同步插值（起点帧禁用过渡，避免从终点倒着动），内容层 `opacity 160ms` / `translateY(120→260ms)` 延迟 200ms 淡入上浮；收拢 360ms 后留 60ms 再卸载。首个落地见 `components/useCapsuleMorph.ts` 与 LLM 监控面板。

具体落点（与 §2 对应）：

| 组件 | 屏 | 进入状态 | 承接内容 | 收拢 |
|---|---|---|---|---|
| LLM 监控按钮 | 全局 | 流式开始/点击 | 现有监控面板 | Esc/点外部 |
| `.thumb--gen` | 图 | 生成/准备预览 | 阶段、已用时、取消 | 完成/失败/取消 |
| 预览设定板按钮 | 图 | 点击预览 | 提示词只读、画幅、确认生成 | 返回/确认 |
| 开始拆分按钮 | 镜 | 确认配置后 | `.splitrun` 运行态 | 收拢后任务继续 |
| 生成这一段/重新生成 | 画 | 确认后 | 排队/生成中、已用时、取消 | 完成/失败 |
| 测试连接 | 设置 | 点击 | 成功/失败 + 延迟 | 自动 4s 或手动 |
| 检查更新 | 设置 | 点击 | 版本、体积、进度、暂停 | 手动；下载中保留顶栏点 |

明确不做：配置对话框、覆盖/删除确认、导入、灯箱、节点生成（进度落节点内）。

### 3.2 动态弥散光晕边框

只 3 处，纯装饰：

1. `.assetstage`（图 · 主图台）
2. `.splitrun`（镜 · 运行面板，仅运行期）
3. `.canvas__stage`（画 · 成片台，无片时静态）

实现约束：

- `::before`：1.5px conic 渐变（`--glow-warm → --glow-violet → --glow-blue → --glow-warm`），mask 只留边框，12s 线性旋转。
- `::after`：blur(28px) 背光，6s 呼吸（opacity 0.28↔0.55，scale 1↔1.03），与旋转错频。
- 只动 `transform` / `opacity`；不逐帧重绘 `filter`；面板超过视口 60% 不启用。
- `aria-hidden="true"`；减弱动效时固定角度、固定 `opacity: 0.35`。
- 不放在：列表行、项目卡、顶栏、设置表单、画布节点、任何可点击小控件。

### 3.3 其余动效

- 浮层：`--dur-base` / `--ease-standard` 进，`--dur-quick` / `--ease-exit` 出；位移不超过 8px。
- 微交互：`--dur-instant`，只改颜色、透明度、1px 位移；按压 `scale(0.98)`。
- 列表增删：`--dur-base`；新行淡入，删除不播放退场（避免等待）。
- 运行状态点：仅运行中呼吸，reduced-motion 停止。
- 进度条：宽度过渡 200ms 线性，不用缓动（避免进度看起来「跳跃」）。
- 禁止：整页淡入、滚动视差、装饰性漂浮、无状态循环动画。

---

## 4. 组件状态契约

### 4.1 按钮（`.btn` / `Button`）

| 状态 | 表现 |
|---|---|
| rest | 变体底色，`--ink` / `--on-accent` |
| hover | 表面升一阶或 `--accent-strong`；不放大 |
| focus-visible | 2px `--accent` 环 + 2px offset |
| active | `scale(0.98)`，`--dur-instant` |
| disabled | `opacity: .45`，无 hover/动画，`cursor: not-allowed` |
| loading | 宽度锁定，文案换「…中」，`aria-busy`；可形变者进入胶囊 |
| success | 短暂 `--ok` 勾选 1.6s，不弹 Toast |
| error | 短暂 `--danger` 抖动一次（≤120ms），同时出错误块 |

### 4.2 输入 / 下拉 / 文本域

- 底 `--bg-sunken`，边 `--line`，字 `--ink`，占位 `--ink-3`。
- focus：边 `--accent` + 环；invalid：`--danger`；disabled：`--ink-disabled`。
- 下拉用 `color-scheme: dark`，选项面板跟随系统深色。

### 4.3 徽标 / 状态

| 语义 | 底 | 字 |
|---|---|---|
| 进行中 / 选中 | `--accent-soft` | `--accent-strong` |
| 成功 / 已锁定 | `--ok-soft` | `--ok` |
| 待更新 / 警告 | `--warn-soft` | `--warn` |
| 失败 / 删除 | `--danger-soft` | `--danger` |
| 中性 / 群像 / 版本 | `--bg-overlay` | `--ink-2` |

### 4.4 面板与卡片

- 卡 `--bg-raised` + 1px `--line`，圆角沿用现有；悬停只升 `--bg-overlay` 或 `--line-strong`，不位移。
- 内嵌区块 `--bg-overlay` 或 `--bg-sunken`，同一卡内最多两级。
- 面板头（`.panel__head`）用 5% `--ink` 叠色，保持低沉。

### 4.5 画布节点

| 状态 | 描边 | 其他 |
|---|---|---|
| 默认 | 1px `--line` + 1px 类型色（低透明） | 类型图标着色 |
| 悬停 | `--line-strong` | — |
| 选中 | 2px `--accent` | 编辑浮层在节点下方 |
| 运行中 | 1.5px conic 旋转（`--accent`） | 节点内文案 + 取消 |
| 成功 | `--ok` 1.2s 后回落 | — |
| 失败 | `--danger` 常驻 | 错误摘要 |
| 缺参考 | 虚线 `--line-strong` | 提示文字 |

---

## 5. 分阶段计划

阶段划分原则：先地基、再全局、从「收益最大 + 风险可控」的屏开始，最后处理独立窗口与清理。每阶段一个可独立回退的 commit。

### Phase 0 · 地基（不可见）

- 落 §1.2 动效 token；把 `--rail-*` 映射过去。
- 统一焦点环、z-index 档位表、阴影弱化。
- `Button` 增加 loading / success / error 状态约定。
- 新增 `components/capsule.tsx` 骨架（未接入任何屏）。
- 修复或替换已坏的 `test:asset-ui`，建立截图基线目录约定。
- 验证：`typecheck`、`build`、`npm test`；`runRailAnimQa`；截图对比「除焦点环外无变化」。
- 退回：删除 token 映射与胶囊骨架即可，无屏改动。

### Phase 1 · 全局骨架

- 侧栏、顶栏、Toast 重制；LLM 监控改胶囊（首个试点）。
- 验证：`runRailAnimQa`、LLM 流式手测、三态截图、reduced-motion。
- 退回：单 commit revert，LLM 面板恢复绝对定位。

### Phase 2 · 图 · 资产

- 主图台光晕；生图/预览胶囊；视觉细节右侧面板；替换 3 处原生 confirm。
- 验证：`runImageGenQa`、`runPromptRegenQa`、`runAssetBriefQa`、`runExtractQa`、截图三态。
- 退回：光晕可整体关闭（仅移除伪元素类），胶囊可回退为按钮 + 行内状态。

### Phase 3 · 镜 · 分镜

- 运行面板光晕；「开始拆分」运行态（A 或 B，需批）；卡片与状态重制。
- 验证：`runSplitQa`、`runSplitModesQa`、`runSplitEmptyQa`、`runSplitSetsQa`、`runShotsQa`、`runShotsBindQa`、`runShotsExportQa`；关窗不中断回归。
- 退回：运行面板回到对话框，光晕保留或关闭均可。

### Phase 4 · 画 · 成片 + 任务页

- 成片台光晕；生成/重新生成胶囊；确认弹窗与版本列表；任务页状态。
- 验证：`runCanvasQa`（generate/cancel）、`runCanvasEmptyQa`、`runVideoPlayQa`、`runVideoStallQa`、`runVideoFramesQa`、`runTasksQa`。
- 退回：生成态回按钮 + 舞台文案。

### Phase 5 · 文 · 剧本 + 导入 + 首页

- 稿纸与 tab；导入 sheet；项目卡与空态。
- 验证：`runScriptQa`、`runScreenplayQa`、`runImportQa`、`runProjectQa`。

### Phase 6 · 设置 + 工作台

- 入口卡、服务卡、测试连接/检查更新胶囊、表单；技能树与编辑区。
- 验证：`runSettingsTabQa`、`runSettingsAddQa`、`runUpdateQa`、`runComfyQa`、`runStudioQa`、`runH3SkillQa`、`runWuxiQa`、`runConfigQa`。
- 退回：胶囊回行内状态，其余为样式层。

### Phase 7 · 创作画布窗口

- 头部、节点四态、状态指示器色值、6 个 Popover、预览、2 处原生 confirm。
- 验证：`runCanvasH3Qa`、`runCanvasBriefQa`；1024×700；节点状态九宫格截图。
- 退回：按组件 commit 回退；token 若抽共享源，保留双份兼容一个版本。

### Phase 8 · 收尾

- 删除被替换的旧样式与旧弹窗实现；z-index 表落地；键盘与 reduced-motion 全量走查。
- 回填规范 §2/§3/§4/§5/§6/§9/§10 的待填项。
- 验证：全量 `npm test` + 全部相关 QA + 手测清单。

---

## 6. 每阶段统一验证口径

1. 静态：`npm run typecheck`、`npm run build`。
2. 回归：`npm test`（结构回归 10 项、`db:verify` 51/51）；新增/删除目录同步登记 `docs/architecture/README.md`。
3. 界面证据：对应 `STARMIX_QA` 流程 + `STARMIX_QA_ARTIFACT_DIR` 截图；每条新动效至少三态（空闲/进行中/结束）。
4. 减弱动效：CDP `Emulation.setEmulatedMedia` 模拟 `prefers-reduced-motion: reduce` 再截一次。
5. 可访问性：Tab 走查、Esc 收拢、焦点回归、`aria-expanded` / `aria-live`、对比度只用 token。
6. 性能：只动 `transform`/`opacity`；抽帧确认无 layout/paint 抖动；光晕最多 3 处。
7. 回退：每阶段独立 commit，不推送；失败 `git revert`。不引入主题/动效开关（单一主题下开关就是「看不见的东西」）。

---

## 7. 风险登记

| 风险 | 影响 | 对策 |
|---|---|---|
| `styles.css` 体量与末尾覆盖块 | 新规则被反向压住 | Phase 0 先收敛覆盖块；每屏只追加 token 引用 |
| 胶囊替换弹窗 | 异步结果/焦点丢失 | 状态提升、收拢不取消、结果徽标兜底 |
| 长任务被误取消 | 拆镜/生图/视频白跑 | 关闭仅收拢；取消必须显式二次确认 |
| 光晕性能 | 大面板每帧重绘 | 固定 blur 伪元素、只动 opacity/transform、3 处上限 |
| z-index 冲突 | 面板被遮挡 | Phase 0 落档位表；顶栏 `position: relative` |
| 画布 token 双份 | 主窗与画布漂移 | Phase 7 前抽共享变量源或加校验 |
| 原生 confirm 遗留 | 深色下白底系统弹窗 | 全部替换为统一确认弹窗 |
| QA 脆弱 | 无法证明回归 | 先修 `test:asset-ui`；其余用进程内 QA + 截图 |
| reduced-motion | 形变消失导致状态不可见 | 保留 120ms 淡入淡出 + 文字/徽标 |

---

## 8. 待批项（准则 2）

1. LLM 监控从绝对定位浮层改为按钮形变。
2. 资产「预览设定板/单人像/群像」从居中对话框改为胶囊；若胶囊承载不下，是否接受改为右侧宽面板。
3. 资产「视觉细节」改为右侧抽屉式面板。
4. 自动拆镜运行态二选一：A 按钮形变承接 `.splitrun`；B 保留对话框 + 光晕。
5. 画页「生成这一段」改为胶囊，舞台只留占位。
6. 设置「测试连接」「检查更新」改为胶囊。
7. 光晕最终 3 处是否包含成片台。
8. 5 处原生 `window.confirm` 替换为统一确认弹窗（不改变文案与决策）。

---

## 9. 建议的第一批（可独立回退）

Phase 0 → Phase 1 的 LLM 监控试点 → Phase 2 的生图按钮与主图台光晕。三步即可同时验证「形变」与「光晕」两种语言，且不动信息架构。

---

## 10. 附：逐屏「一个决定」清单

| 屏 | 这屏替用户决定的唯一一件事 | 唯一主操作 |
|---|---|---|
| 首页 | 进哪个项目 | 新建/进入项目 |
| 导入 | 这批文本怎么切集 | 解析 → 预览 → 确认导入 |
| 文 | 这一集读哪份稿、改哪份稿 | 保存 |
| 图 | 这个资产的造型定不定 | 生成/确认造型 |
| 镜 | 这一段的分镜写不写回 | 开始拆分/保存 |
| 画 | 这一段出不出片 | 生成这一段 |
| 任务 | 后台任务现在什么状态 | 查看结果/取消 |
| 工作台 | 这个技能改不改 | 保存/启用 |
| 设置 | 这个配置改不改 | 保存 |
| 创作画布 | 这张图的参数调不调 | 生成 |
