# Starmix 实施交接文档（界面风格重构 · 视觉/动效清理 · 跨项目界面约定接入 · 仓库待办盘点）

> 位置：`C:/Users/Holly/Documents/Palace/Starmix/design/ui-refresh/HANDOFF.md`　｜　交接日期：2026-12-19
>
> 本轮只筹备：**只读仓库 + 新增本文件**，没有修改任何产品源码、没有改 SharedContent / Inkstone / 用户数据。实施由另一台设备上的 agent 接手。
>
> 读者假设没看过任何聊天记录。所有路径以仓库根 `C:/Users/Holly/Documents/Palace/Starmix` 为基准（SharedContent 路径除外）。

---

## 0. 一分钟上手

1. **现在是什么状态**：方案（渐变底 + 玻璃卡 + 紫靛强调、浅色 + 深色「墨夜」）、可交互预览、改前/改后对照页、视觉动效未接线审查都已完成；**产品源码还是旧的暖琥珀主题，一项都未实施**。
2. **先读四份**：根 `AGENTS.md`（项目铁律）→ `agent-rules/ui-design-spec.md`（现有界面规范，仍是旧色板）→ `design/ui-refresh/plan.md`（重构方案）→ `design/ui-refresh/unwired-visual-audit.md`（未接线/未生效审查）。
3. **开工前先向用户确认**：§3 的 Q1–Q5（界面重构 5 项拍板）以及 Q6–Q8（reduce 策略、主图台光晕、`notice--error`）。不要按默认建议直接开干；有明确指示才继续。
4. **原则**：用户定了「**没生效就移除干净**」——审查确认不生效且未接线的死样式、无定义钩子类名、未消费 token、不可达断点，按「该删就删、该补就补」处理；但**已接线、只是被 `prefers-reduced-motion: reduce` 停用的动效不能删**（见 B7）。
5. **推荐执行顺序**：用户确认 → B1（`notice--error`，独立小修）→ P1 主题与外壳（连同 B3–B6 清理）→ P2 首页+文 → P3 图/镜/画 → P4 任务/设置/浮层 →（Q4 同意才做）P5 创作画布窗口 → 跨项目约定接入（C1，可在 P1 前后各跑一次）→ 文档同步。**D 类仓库其他待办不要混进本轮界面提交**，逐项另排期。

---

## 1. 当前状态与基线（2026-12-19 实测）

| 项 | 实测结果 |
| --- | --- |
| 仓库根 | `C:/Users/Holly/Documents/Palace/Starmix`（非新克隆；`main` 跟踪 `origin/main`，**ahead 7**） |
| 分支 / HEAD | `main` @ `19c1de3` `chore(qa): 清理已下线 prompt-edit 自检残留入口` |
| 最近结构提交 | `8458b16`、`c14ebb5`（删未接线界面原语与四个依赖）、`04405de`（资产/成片/拆镜大界面按截面拆件）、`05c8923`（features 收为四环五区） |
| 工作区状态 | 跟踪文件无修改；仅 `design/ui-refresh/` 未跟踪（**34 个文件**，`git status --porcelain -uall` 全为 `??`，未提交、未 push） |
| 产品源码 | **未改**：`src/renderer/src/theme.css`（188 行）与 `styles.css`（7982 行）仍是暖琥珀 + 12px 卡片旧主题 |
| 本机环境 | Windows；`C:\Program Files\nodejs\node.exe` **v26.15.0**；`C:\Program Files\nodejs\npm.cmd` **11.21.3**（换设备后用 `where node` / `where npm` 复核） |
| 消费者 | 另一台设备接手实施；本机只做筹备。用户真实数据在 `%APPDATA%\starmix\data`（开发版 `starmix-dev`），不得触碰 |

> 提醒：`design/ui-refresh/` 目前是未跟踪文件。是否先提交这批设计产物由用户决定（AGENTS.md「积极提交」默认按主题提交；**推送、tag、改历史必须先问**；默认不新建分支，直接在 `main` 改）。

---

## 2. 硬性边界与禁止事项

- **不动用户真实数据与应用数据库**：不读写 `%APPDATA%\starmix\data`、`%APPDATA%\starmix-dev\data`、仓库 `data/`（旧位置）。任何运行/QA 必须用隔离临时目录：环境变量 `STARMIX_DATA_DIR` 指向临时目录，Electron `userData` 也指向临时目录（仓库现成 QA 脚本都在 `.tmp/<流程>-*` 下自建隔离目录，见 §5）。
- **不调用真实模型 / 不联网验证**：不跑会请求真实 LLM/视频/图片服务或外部网络的流程；不消耗配额。需要真机付费探针的条目（如 D5）只登记，等用户批准。
- **不改 SharedContent、Inkstone 或其他项目**：Starmix 的方案/预览/对照/审查/交接文档一律放 Starmix 项目目录内（`design/` 或 `docs/`）。SharedContent 只读参考；确实要同步其内容（C2）必须先拿到用户明确授权。也不要往 SharedContent 写密钥/密码。
- **不改产品源码以外的"顺手"东西**：不动数据库迁移、IPC、业务逻辑、生成链路；界面重构原则见 plan.md §5 行 197（"确认后再动源码"）。
- **不要把参考规范的旧值当真**：`agent-rules/ui-design-spec.md` §1 的 token 表、`docs/plans/ui-redesign.md`、SharedContent `界面设计约定.md` §11 与 `ui-token-manifest.json` 里仍写 Starmix「暖琥珀 / 12px 卡片」，与本轮新方向冲突——实施时按 A-P1 / C1 / C2 同步，未获授权前不改 SharedContent。
- **提交 / 收尾纪律**（来自 `AGENTS.md`）：
  - 每个可独立说明、可单独回退的改动单独提交（`<type>(<scope>): <中文一句话>`），不把无关主题混进一笔；推送 / tag / rebase / force push 先问用户。
  - 新增或删除**目录**必须登记 `docs/architecture/README.md` 的 structure 区块，否则 `test:structure`（pre-commit 钩子）会拦；新测试要进 `package.json`。
  - 收尾前跑 `git status` 与 `git diff` 自查；确认没有临时脚本、`.tmp` 产物、构建产物、真实数据混入提交。
  - 界面改动验证口径：`npm run typecheck`、`npm run build`、`npm test`；新增动效至少留空闲/进行中/结束三态截图，并另截 `prefers-reduced-motion`。
  - 发现派发指令与 `AGENTS.md` / `Palace/AGENTS-common.md` 冲突：先报告，不默默执行。

---

## 3. 待用户确认项与默认建议

> 标 ★ 的是开工前必须确认；其余可在进入对应阶段前确认。「默认建议」只是建议，不是已定事项。

### 3.1 界面风格重构（plan.md §7，行 236 起）

| ID | 待拍板问题 | 选项 | 默认建议 | 说明 |
| --- | --- | --- | --- | --- |
| **Q1 ★** | 是否保留深色外观？ | 保留双主题（浅色 + 墨夜）/ 只做浅色并去掉外观入口 | **保留双主题** | plan.md §2.2（行 96）已给墨夜全套色值，`shots/after/dark/` 有 9 张截图；去掉会删既有功能，必须用户明确同意 |
| **Q2 ★** | 顶栏结构变化：拆镜引擎移到「镜」页、当前集移到侧栏、任务/配置页隐藏「导入小说」 | 同意 / 部分调整 / 不改 | **按方案执行**（plan.md §3.0 行 115） | 属于交互位置调整，必须先确认 |
| **Q3 ★** | 资产页是否默认选中首个资产并展开三栏？ | 默认选中首个并展开 / 保留空白首屏 | **默认选中首个并展开** | plan.md §3.3（行 137）与 §7 第 3 条；改动后首屏不再空白 |
| **Q4 ★** | 创作画布窗口（P5）是否纳入本轮？ | 纳入 / 先只做主窗口 P1–P4，P5 另排 | **纳入**（若排期紧可拆成后续单独任务） | P5 要改 `vendor/ai-canvas` 独立构建，工作量大于主窗口（plan.md §3.8 行 169） |
| **Q5 ★** | 字体方案 | 沿用系统回退（Windows = Microsoft YaHei UI + 宋体/SimSun，不引入在线字体）/ 额外引入衬线字体文件 | **沿用系统回退，不引入在线字体** | 引入字体会增体积并涉及离线打包；plan.md §7 第 5 条 |

### 3.2 视觉 / 动效审查整改（unwired-visual-audit.md）

| ID | 待拍板问题 | 选项 | 默认建议 | 依据 |
| --- | --- | --- | --- | --- |
| **Q6 ★** | `prefers-reduced-motion: reduce` 策略是否放宽？ | A 维持现规范：reduce 下停形变/旋转/呼吸，只留 120ms 淡入（当前机器实测 reduce=true，所以看起来"没生效"）/ B 对个别关键动效放宽（如胶囊形变、光晕、资产抽屉） | **A 维持规范、不放宽**；验收时在 Windows 开启"显示动画"（用 DevTools 模拟 `no-preference`）另截一组。**不要删已接线的动效** | audit §1.2 行 25；`agent-rules/ui-design-spec.md` §8 行 142、§9 行 185；如选 B 需同步 spec §8/§9 且仅限关键动效 |
| **Q7 ★** | 资产主图台光晕：常驻还是仅生成中显示？ | 常驻 / 仅 `selectedGenerating` 时显示 | **常驻**（`docs/plans/ui-redesign.md:197` 原意「主图台光晕」），修复写法并处理裁切 | audit §2.1 行 48；现在 `glow` 条件只切 `isolation`，光晕层始终渲染且左侧约 28px 被 `.assetdetail` 裁掉 |
| **Q8 ★** | `.notice--error` 缺失（6 处错误块显示成琥珀警告） | A 6 处 JSX 统一改 `notice--danger` / B 在 `styles.css` 补 `.notice--error` 复用 danger 变量 | **A 改 JSX 为 `notice--danger`**（不新增重复类名） | audit §2.2 行 58 |
| Q9 | 不可达响应式断点如何处理？ | A 删除 ≤980px 的规则，保留 1060/1100 窄带规则 / B 下调窗口 `minWidth` 让断点可达 | **A 删除**（没生效就移除干净）；选 B 会改变窗口行为，需产品确认 | audit §2.5 行 99 |
| Q10 | 未定义 / 未消费 token 如何处理？ | 随 P1 统一对账：新方向实际用到的保留，无人 `var()` 引用的删；`--bg-soft` 两处改现有 token | **按 A 执行**；同步修 `theme.css` 顶部失实注释与 `test-theme.mjs` 的 `SHARED_TOKENS` | audit §2.5 行 99；plan.md §2.1 行 64 |
| Q11 | 8 个「JSX 挂了但无 CSS 规则」的钩子类名，逐个补还是删？ | 见 B4 表格逐项建议 | **补有排版/可读性影响的 4 项，删纯提示性/无用的 4 项**（可整体采纳） | audit §2.4 行 86 |
| Q12 | 旧文档状态同步（docs/README 等）是否随实施一起做？ | 一起做 / 另开 docs 提交 | **一起做**（不改产品行为，属纯文档） | 见 D6 |

### 3.3 跨项目界面约定

| ID | 待拍板问题 | 选项 | 默认建议 | 说明 |
| --- | --- | --- | --- | --- |
| Q13 | 是否现在做 SharedContent 方案里「P1 接 Starmix」：新增 `scripts/test/test-ui-contract.mjs` + `scripts/test/ui-contract.config.json`，接入 `npm test`，改 AGENTS/规范指引 | 做 / 暂缓 | **做**（约 1–2 小时，低风险；SharedContent 目录不存在时测试 SKIP） | `SharedContent/跨项目界面共享方案.md` §6；本机 SharedContent 在 `C:/Users/Holly/Documents/Palace/SharedContent`，与 Starmix 同级 |
| Q14 | 是否授权同步更新 SharedContent？ | 授权随实施一起改 / 由用户或维护 SharedContent 的流程改 | **不擅自改**；实施者只输出待回写清单，用户发话再改 | 冲突条目见 C2；约定 §12 回写流程 |
| Q15 | 仓库其他待办（D 类：云接入、COCO 待批、拆镜后续、三期分层）是否纳入本轮？ | 不纳入 / 挑部分 | **不纳入**，只在本文件登记，逐条批准后再开工 | 这些都不是界面风格重构范围 |

---

## 4. 可执行工作项清单

> 优先级：**P0** = 先确认或独立可见缺陷；**P1** = 本轮界面重构主线；**P2** = 随主线清理/同步；**P3** = 仓库其他待办（另排期）。
> 行号来自 2026-12-19 实测/审查；改代码后行号会漂移，动手前用当前文件重定位。涉及文件路径均为仓库相对路径。

### W. 开工与收口（所有工作流共用）

| 编号 | 优先级 | 依赖 | 涉及文件 | 动作 | 验收 / 验证 |
| --- | --- | --- | --- | --- | --- |
| W1 开工基线 | P0 | 无 | — | 先读 AGENTS.md、`Palace/AGENTS-common.md`、`agent-rules/ui-design-spec.md`、plan.md、audit；跑 `git status --short --branch`、`git log -3 --oneline` 确认 HEAD 与未跟踪范围；把 §3 问题一次问清用户并记下答复 | 用户对 Q1–Q5、Q6–Q8 有明确答复；基线无意外改动 |
| W2 阶段提交 | P1 | 各阶段 | 各阶段文件 | 每阶段一个可单独回退的 commit；先跑 `npm run typecheck`、相关测试；不 push | `git show --stat` 每笔主题单一；无临时文件 |
| W3 总验收 | P1 | P1–P4（P5 若纳入） | `design/ui-refresh/` 截图 | 按 A6 清单截图（浅色/深色/reduce）并与 `shots/after/` 对照；`npm test` 全绿；`git status` 干净（只剩预期设计产物） | 见 A6 |

---

### 工作流 A：界面风格重构实施（来源 `design/ui-refresh/plan.md`）

总原则：**沿用 `theme.css` 现有语义 token 名换值**，不改名（保证 `npm run test:theme` 同名约束、画布侧 shadcn 派生变量、SharedContent 24 角色映射都不破）；色值只写进 `theme.css`；组件/TSX 不写裸色、不写死 Tailwind 主题色类。

#### A-P1 主题与外壳（阶段 P1）
- **优先级**：P1　｜　**依赖**：Q1、Q2、Q5 确认
- **涉及文件**：
  - `src/renderer/src/theme.css`（188 行；浅色 `:root` + 深色媒体查询两块）
  - `src/renderer/src/styles.css` 外层区段：body 底约 16-22；`.rail` 189-247；reduce 块 366-371；`.navitem` 452-457；`.topbar` 488-502；`.engineswitch` 544；`.content > *` 995-999（被后文覆盖）；`.btn--primary` 1032-1036；玻璃面板组约 6796 起；reduce 块 7439-7452 等
  - `src/renderer/src/components/Rail.tsx`、`HomeBar.tsx`、`ThemeMenu.tsx`、`App.tsx`
  - `scripts/test/test-theme.mjs`（`SHARED_TOKENS` 清单与断言；当前白名单只有 `src/platform/core/theme.ts`）
- **动作**：
  1. 按 plan.md §2.1（行 64）写浅色 token 表；所有标「新增」的 token（`--mesh`、`--paper`、`--accent-fill`、`--accent-grad`、`--sel-grad`、`--line-strong/--edge` 等，以方案表为准）必须在 `:root` 与深色块**两块同名写全**；保留 `--bg-base/--bg-raised/--bg-overlay/--bg-elevated/--bg-sunken`、`--ink/--ink-2/--ink-3`、`--line`、`--accent/--accent-strong/--accent-soft`、`--ok/--warn/--danger` 及 `-soft` 等既有角色名。
  2. Q1 保留双主题时，按 plan.md §2.2（行 96）写深色「墨夜」块；同步 `test-theme.mjs` 的 `SHARED_TOKENS`（新增共享 token 加入；删掉的从中移除，否则回归会拦）。
  3. 重写外壳基础规则：侧栏 216px 浮动玻璃卡 / 收起 64px（plan 与 preview 口径；注意 audit 指出时长 240ms vs 现 `--dur-base` 320ms，reduce 下 120ms，实施时统一并记录）；顶栏改玻璃胶囊（保留 `position: relative; z-index: 20`，规范 §4）；按钮层级（主按钮紫靛渐变 `--accent-grad`，次按钮半透明白+白边等，一屏一个主按钮）；输入、胶囊徽标、卡片（18–21px 圆角/玻璃底/白边/两层柔影）、页头规范。
  4. 顶栏从 7 控件收到 3–4 个：左「⌂ + 项目 / 第 1 集 / 当前页」，右「LLM 输出 + 导入小说 + 刷新 + 外观」；拆镜引擎移到「镜」页、当前集移入侧栏、任务/配置页隐藏「导入小说」（按 Q2 用户定案）；删除页头重复的「← 返回 / ← 项目」。
  5. 背景渐变层（preview 的 `--mesh` 五层 radial/linear）接到主窗口壳层；`.stage::before` 等按新 token 接。
- **验收标准**：`npm run test:theme` 通过且两块同名 token 齐全；浅色与深色外壳（首页 + 工作区）截图接近 `shots/after/` 与 `shots/after/dark/`；拆镜引擎只在镜页出现；组件里无裸色。
- **验证命令**：`npm run test:theme`；`npm run typecheck`；`npm run build`；`npm run test:theme-ui`（先 build）。

#### A-P2 首页 + 文（阶段 P2）
- **优先级**：P1　｜　**依赖**：P1
- **涉及文件**：`src/features/writing/project/renderer/ProjectsView.tsx`；`src/features/writing/screenplay/renderer/ScriptView.tsx`；`src/renderer/src/styles.css` 对应区段
- **动作**：
  - 首页（plan §3.1 行 125）：胶囊顶栏；页头「kicker → 我的剧目 → 一句说明」+ 右侧唯一主按钮「＋ 新建项目」，与 1160px 卡片栅格同宽；项目卡改纸间作品卡节奏（顶部渐变封面块 + 首字 + 当前徽标 + 题材/比例 + 剧名 + 集数/资产/时长 + 底部分割 + 编辑时间/进度胶囊；改名/删除在悬停或聚焦浮出在卡底右侧，不靠纯 hover 藏关键状态）。
  - 文页（plan §3.2 行 131）：删页头「← 项目」；「原文 / 剧本稿」做玻璃分段，重新转换降为文字按钮，主按钮只留「保存 Ctrl S」；右栏改独立玻璃卡（面板头 44px + 键值行 36px）；稿纸衬线 15px / 行高 1.95；保留保存状态文字、Ctrl+S、原文构成等既有逻辑。
- **验收标准**：与 `shots/after/home.png`、`shots/after/script.png`（及深色版）对照；一屏一个主操作；不改 IPC/业务逻辑；改名/删除/保存/转剧本行为不回归。
- **验证**：同 P1；手动走查首页新建/改名/删除/进入项目、文页切换原文/剧本稿/保存/重新转换。

#### A-P3 图 / 镜 / 画（阶段 P3，重排最多）
- **优先级**：P1　｜　**依赖**：P1；Q3、Q7 确认
- **涉及文件**：
  - 图：`src/features/assets/renderer/AssetWorkspace.tsx`（约 1105 行）、`AssetList.tsx`、`AssetToolBars.tsx`、`AssetDetailPanel.tsx`、`AssetImageGrid.tsx`、`Lightbox.tsx`、`AssetPromptPanel.tsx`
  - 镜：`src/features/storyboard/renderer/ShotsView.tsx`、`SplitDialog.tsx`、`SplitFactEditor.tsx`、`SplitRunPanel.tsx`、`SplitPriorContext.tsx`、`dialog/*`
  - 画：`src/features/film/renderer/CanvasView.tsx`、`canvas/*`（`CanvasHeader` / `SegmentList` / `ReferencePanel` / `PreviewPanel` / `GenerationPanel` / 各 Dialog 等）
  - `src/renderer/src/styles.css` 对应区段
- **动作**：
  - 资产页（plan §3.3 行 137）：四个全局风格下拉收进「项目全局风格」玻璃条（摘要 + 状态胶囊 + 缺失提醒 + 展开/编辑）；分类改列表卡顶部分段控件「全部 / 角色 / 场景 / 道具」；资产列表改 46px 缩略图 + 名称 + 造型/候选数；三列 246px / 自适应 / 264px；按 Q3 默认选中首个并展开（或保留空态）；中间主图台按 Q7 处理光晕（见 B2）；页头去「配置中心」，只留「＋ 新增资产（次）」与「再次提取（主）」（以用户/方案定稿为准，保证一屏一个主按钮）。
  - 镜页（plan §3.4 行 147）：页头动作从 5 个减到引擎分段 + 导出 + 新增段落 + 自动拆分（主）；「送入画布」下沉到段落标题旁；警告条浅琥珀玻璃；套数胶囊组；选中段淡紫渐变；镜头卡内下拉固定 64px 宽；承接/音景折叠/校验条/两列镜头卡保留。
  - 成片页（plan §3.5 行 153）：页头只留「刷新（文字）+ 生成全部（主）」；「重新生成」只出现一次（段落标题右侧小主按钮）；参考图改 3 等分栅格完整可见；视频舞台墨紫径向深底 + 空态说明 + 「生成这一段」。
- **验收标准**：与 `shots/after/assets.png`、`shots/after/shots.png`、`shots/after/film.png`（及深色）对照；三张参考图在一屏内完整可见无横向滚动；资产首屏不再是空白；B2–B6 落在这些文件的清理一并完成；功能（提取/绑定/拆分/生成入口）不回归。
- **验证**：`npm run typecheck`、`npm run build`、`npm test`；界面 QA（先 build）：`npm run test:asset-ui`、`npm run test:asset-electron`、`npm run test:split-electron`、`node scripts/qa/qa-canvas-home-electron.mjs`（按改动范围选择，均自建 .tmp 隔离目录）。

#### A-P4 任务 / 配置中心 / 浮层（阶段 P4）
- **优先级**：P1　｜　**依赖**：P1
- **涉及文件**：`src/renderer/src/panes/tasks/index.tsx`；`src/renderer/src/panes/settings/index.tsx`；`src/renderer/src/panes/local-model/index.tsx`（如涉及）；`src/renderer/src/components/ui/confirm-dialog.tsx`；`src/features/storyboard/renderer/dialog/*`；`src/features/writing/project/renderer/ImportView.tsx`
- **动作**：
  - 任务页（plan §3.6 行 159）：1000px 居中列；38px 类型色方块（视频=紫）；标题 + 状态两层；时间/时长右对齐；「去画页」次按钮；顶栏隐藏导入小说。
  - 配置中心（plan §3.7 行 164）：删「← 返回」；860px 网格；瓦片统一「38px 淡紫图标方块 + 标题 + 一句说明 + 右胶囊摘要 + 箭头」。
  - 浮层（plan §5 P4 行 206）：导入浮层、确认弹窗、拆分弹窗换肤（实底 `#f9f6fb`、20px 圆角、白边、浮层投影、遮罩；确认框唯一主按钮，危险操作危险色；Esc 取消、焦点进弹窗、关闭回触发元素——`ui-design-spec.md` §5/§6/§9 硬底线）。
- **验收标准**：对照 `shots/after/tasks.png`、`shots/after/settings.png`；弹窗键盘/焦点行为不回归；无原生 `window.confirm/alert` 新增。
- **验证**：同 P1；`npm run test:theme-ui`；相关 QA（导入/拆分）按改动选择。

#### A-P5 创作画布窗口（阶段 P5，**仅 Q4 同意纳入时**）
- **优先级**：P1（条件项）　｜　**依赖**：P1 token 定稿；Q4 确认
- **涉及文件**：`vendor/ai-canvas`（上游源码，固定提交，产物经 `npm run canvas:build` → `resources/canvas/`）；`src/features/canvas/renderer/entry.tsx`（当前只 import `@canvas/index.css`，**未 import** Starmix `theme.css`）；`src/features/canvas/renderer/ui/canvas-home.tsx` 及宿主 UI；构建脚本 `scripts/tools/build-canvas.mjs`
- **动作**（plan §3.8 行 169）：窗口顶栏换与主窗口同款玻璃胶囊（品牌 + 创作画布 + 回到工作台 + 外观）；页面底换同一渐变；第一段空态改主玻璃卡（淡紫图标方块 + 标题 + 说明 + 紫靛主按钮「新建画布」），第二段弱化虚线卡；板内节点白卡 16px 圆角 + 类型色图标（图绿/视频紫/资产琥珀/本地图蓝）+ 紫色连线/端口；画布底渐变 + 6% 紫色点阵；缩放条与小地图玻璃胶囊。**先定方案**：如何向 vendor canvas 传主题 token（不要破坏独立构建与上游同步；只改必要处）。
- **验收标准**：1920×1009 截图对照 `shots/after/board.png`；画布窗口与主窗口不再"两套主题"；不破坏画布既有功能与独立构建。
- **验证**：`npm run canvas:build`；`npm run typecheck`；`npm run build`；`npm run test:canvas`（`src/features/film/test/test-seed-layout.mjs`）；`node scripts/qa/qa-canvas-home-electron.mjs`（先 build）；`npm test`。首次 `canvas:build` 可能需要联网装 vendor 依赖，无网时先问用户。

#### A6 总验收与截图
- **静态/回归**：`npm run typecheck`、`npm run test:theme`、`npm test`、`npm run build`（见 §5）。
- **界面截图**（plan.md §5 验收行 212）：用与改前相同的隔离演示数据重截首页、文、资产、镜、画、任务、配置、创作画布 8 页；浅色 + 深色各一组；再截一组 `prefers-reduced-motion: reduce`。截图放 Starmix 项目内（建议 `design/ui-refresh/shots/impl/`，不要写其他项目）。改前对照图已在 `shots/before/`，改后目标图在 `shots/after/`（深色在 `shots/after/dark/`）。
- **逐页对照清单**：首页 `01-home`↔`after/home`；文 `02-script-novel`↔`after/script`；资产 `04-assets`↔`after/assets`；镜 `05-shots`↔`after/shots`；画 `06-canvas`↔`after/film`；任务 `07-tasks`↔`after/tasks`；配置 `08-settings`↔`after/settings`；画布 `09-board`↔`after/board`（1920×1009）。
- **对照方式**：`compare.html` 看 8 组同尺寸改前/改后与规范一览；`preview.html` 可切改前/改后/并排、浅色/深色、九页、画布内可点。
- **可访问性硬底线**：焦点环 2px + offset 2px；键盘可达；确认框默认焦点在取消；Esc 取消并回焦；正文对比度 AA（浅色 `--accent` ≥4.5:1 用于文字时用 `--accent-strong` 等方案指定值）；状态不只靠颜色。

---

### 工作流 B：视觉 / 动效审查整改（来源 `unwired-visual-audit.md`，全部条目）

> 「没生效就移除干净」：下列 B1–B6 均为审查确认的真实问题；B7 是**已接线但被 reduce 停用**，**不能删**。

#### B1（P0，独立可先修）错误提示缺 `.notice--error` 样式
- **依赖**：Q8　｜　**文件行号**（6 处 JSX）：
  - `src/features/storyboard/renderer/ShotsView.tsx:694`
  - `src/features/storyboard/renderer/SplitFactEditor.tsx:87`
  - `src/features/storyboard/renderer/SplitRunPanel.tsx:241`、`:339`
  - `src/features/storyboard/renderer/dialog/ReviewNotices.tsx:58`、`:97`
  - 样式现状：`.notice` 基类 `styles.css:3445-3469` 是琥珀警告色；危险变体只有 `.notice--danger`（`styles.css:6915-6923`）；全文无 `.notice--error`。
- **动作**：默认按 Q8 选 A——6 处 JSX 改 `notice--danger`（保留 `.notice--danger` 样式不动）；如用户选 B 则在 `styles.css` 补 `.notice--error` 复用 `--danger/--danger-soft`。
- **验收**：6 处错误块呈现危险色；`grep` 无 `notice--error`（选 A 时）；`npm run typecheck`、`npm test`、`npm run build`。
- **证据**：audit §2.2 行 58-64。

#### B2（P1）资产主图台光晕条件无效 + 裁切
- **依赖**：Q7　｜　**文件**：`src/features/assets/renderer/AssetDetailPanel.tsx:237-242`（`className` 为 `assetstage` 拼条件 `' glow'`，三个 glow 子节点在条件外始终挂载）；`src/renderer/src/styles.css:7347-7415`（`.glow` 仅 `position/border-radius/isolation`，外观在 `.glow__halo` / `__ring` / `__bloom` / `__spin`，未挂在 `.glow` 下）；`.assetdetail` `styles.css:2154-2170` 带 `overflow: hidden` 裁掉左侧约 28px 光晕；reduce 规则 7439-7452。
- **动作**：
  - 若 Q7 选**常驻**：`.assetstage` 固定带光晕（去掉无效的 `selectedGenerating ? ' glow' : ''` 条件，或让子节点始终渲染并清理无用条件）；
  - 若选**仅生成中**：把三层子节点也放进 `selectedGenerating` 条件，或用 `.glow .glow__halo` 等作用域让 `.glow` 真正控制显隐（二选一，不要两头都留半截）；
  - 处理 `.assetdetail` 裁切：给外层留出血位，或把 `.glow__halo` 的 `inset` 收到不被裁切的范围（不要简单去掉 `overflow: hidden` 导致抽屉/图片溢出，需目测）。
- **验收**：选中资产且未生成时行为符合 Q7 决定（DOM 计算样式/截图证明）；光晕四边不被裁；reduce 下静态淡光表现正常；typecheck + build + 相关 QA。
- **证据**：audit §2.1 行 48-56。

#### B3（P1，随 P1/P3 做）已无任何生产 JSX 引用的死样式删除
逐项在 `src` 的 `.tsx/.ts` 已检索不到类名（含动态模板）：

| 选择器 | styles.css 行号 | 原用途 | 动作 |
| --- | --- | --- | --- |
| `.badge--active`（定义两次） | 1059-1062、6839-6842 | 徽标当前态 | 两处都删 |
| `.panel__note` | 1476-1481 | 面板底部说明 | 删 |
| `.assetpanel--open` | 2619-2621 | 旧折叠面板展开态（JSX 只切 `assetpanel--hidden`） | 删 |
| `.assetpanel__chev` | 2678-2682 | 折叠箭头（结构已移除） | 删 |
| `.assetedit .fieldrow` | 2701-2703 | 旧编辑区行距 | 删 |
| `.fieldrow` | 2870-2875 | 旧字段行 | 删 |
| `.assetedit__foot` | 2940-2947 | 旧编辑区底栏（JSX 只用 `.assetedit__footact`） | 删 CSS，**同时修 QA 选择器**：`src/features/assets/qa/prompt-regen.ts:152` 仍查 `.assetedit__foot .btn--primary`——先确认当前 DOM 的正确父类（`.assetedit__footact`）再改，别让 QA 静默失败 |
| `.tag--accent` | 3392-3395 | 强调标签（仅 `tag--muted` 在用） | 删 |
| `.shotcard__line` / `.shotcard__line--primary` / `.shotcard__line--primary .shotfield--grow` | 4176-4187（含 media 1100） | 旧分镜卡行布局 | 删 |
| `.content > * { max-width: 1040px }` | 995-999 | 被 6781-6784 的 1180px 覆盖 | 删旧值或合并 |
| `.assetedit__prompt` 高度部分 | 2746-2753 与 2755-2759 | 96px 被紧随的 112px 覆盖 | 合并成一条 |
| `.projcard` 过渡里的 `box-shadow 0.15s` | 7136-7154 | hover 的 box-shadow 仍是同一个 `var(--shadow-3)`，该过渡永远无变化 | 删 hover 里重复的 `box-shadow` 或换成真正悬停阴影 |

- **验收**：删完后 `grep -n` 每个选择器在 `src` 中 0 命中（QA 选择器除外且已修）；`npm run test:asset-ui`（或对应 QA）通过；渲染无回退（死样式无引用）。**注意**：若 P1 新主题要用到其中某个名字（如 `.fieldrow` 重写），先与 P1 对齐命名，不要删完又新建同名旧结构；优先在新结构中用新类名。
- **证据**：audit §2.3 行 66-84。

#### B4（P1/P2）JSX 挂了但 CSS 无定义的钩子类名（8 处）
| JSX 位置 | 类名 | 现状/影响 | 默认处置（Q11） |
| --- | --- | --- | --- |
| `src/renderer/src/components/LlmStreamMonitor.tsx:175` | `llmmon__trigger--live` | 无规则；已有 `.llmmon__dot--live` 与计数徽标提示 | 删类名（或补高亮——默认删） |
| `src/features/assets/renderer/AssetImageGrid.tsx:111` | `assetmore__thumb` | 无规则；仍受 `.thumb.thumb--add` 约束，外观正常 | 删类名 |
| `src/features/storyboard/renderer/dialog/ReviewList.tsx:175` | `shottable__cast` | 镜头表出场列；td 吃默认样式，影响小 | 补列宽/换行规则（或删） |
| `src/features/storyboard/renderer/dialog/ErrorNotice.tsx:30` | `spliterror--timeout` | 网关超时变体无规则，仍用 `.spliterror` | 删类名（不需要变体时） |
| `src/features/storyboard/renderer/SplitFactEditor.tsx:44` | `splitfacts__grouping` | 连续场景分组说明块裸排，轻微排版影响 | **补**卡片/间距样式 |
| `src/features/storyboard/renderer/SplitRunPanel.tsx:218` | `splitrun__stage-label` | 继承父级字号颜色，影响很小 | 删类名（或补） |
| `src/renderer/src/panes/update/index.tsx:527` | `updlg` | 更新弹窗宽度变体无规则，沿用 `.dialog` 默认宽 | **补**宽度规则 |
| `src/features/film/renderer/canvas/WorkflowDialog.tsx:86-87` | `wfparams__node`、`wfparams__value` | 工作流参数表节点名/值列无规则，受 `.wfparams td` 约束 | **补**等宽/换行规则 |

- **验收**：每个钩子要么在 `styles.css` 有真实生效规则（并在实际渲染中可见），要么从 JSX 删除；`grep` 对账 0 遗留；不改变业务逻辑；相关 QA 通过。证据：audit §2.4 行 86-97。

#### B5（P1/P2）未定义 / 未消费 token 与失实注释
- **未定义 token**：`styles.css:544`（`.engineswitch`）与 `styles.css:4550`（`.splitplan__extpanel`）使用 `var(--bg-soft, transparent)`，`theme.css` 与 `styles.css` 均未定义 `--bg-soft`。动作：改用现有语义 token（内凹槽用 `--bg-sunken`，面板底用 `--bg-overlay`，按实际层级选择），不要补一个语义模糊的新 token。
- **已定义但无 `var()` 消费**（audit §2.5，需 P1 后再核对一次，因为新方案会用到 `--paper`、`--kind-*` 等）：
  - `--radius`（`theme.css:27`）
  - shadcn 派生整块 `--background`…`--sidebar-ring`（`theme.css:43-73`）——主窗口未用；画布入口 `src/features/canvas/renderer/entry.tsx:3` 只 import `@canvas/index.css`，未 import `theme.css`，所以 `theme.css` 顶部「两个入口都会先 import 这个文件 / 画布与通用组件用」的注释已不成立，**必须改注释或在 P5 真正接通后再写**
  - `--media-scrim` / `--media-scrim-strong`（`theme.css:118-119, 175-176`）
  - `--kind-image` / `--kind-video` / `--kind-asset-image` / `--kind-local-image`（`theme.css:122-125, 178-181`）
  - `--surface-hover`（`theme.css:128, 183`）及派生 `--sidebar-surface-hover`
  - **默认处置（Q10）**：P1 落新主题时逐个确认：被新界面实际 `var()` 引用的保留（如类型色、纸面、媒体遮罩等按方案要用则接线），无人用的删；`--radius` 若新方案不用则从 `theme.css` 与 `test-theme.mjs` 的 `SHARED_TOKENS` 一并移除。删 token 会让 `test:theme` 拦截，记得同步测试清单。
- **证据**：audit §2.5 行 99-108。

#### B6（P1/P2）不可达响应式断点
- **事实**：主窗口最小宽度 `src/main/window.ts:14 minWidth: 1040`；创作画布窗口 `src/features/canvas/main/ai-canvas-window.ts:82 minWidth: 1024`。因此 `styles.css` 中 `max-width: 980 / 900 / 820 / 720 / 620 / 440` 的规则永远不可能在应用窗口内触发：
  - 980：`3120`；900：`6721`、`6775`；820：`7124`；720：`6547`、`6844`、`7230`；620：`1280`、`7230`；440：`7130`
  - `max-width: 1060`（7118）只在主窗口 1040–1060 / 画布 1024–1060 的窄带生效；`max-width: 1100`（1331、1801、3611、4167）只在 1040/1024–1100 生效。
- **动作（Q9 默认 A）**：删除 ≤980 的规则（连同其中只为它们服务的声明）；1060/1100 窄带规则可保留（确实可达）但需在窄带窗口手工验证一次，若也不生效则一并删；不要下调 `minWidth`（除非用户选 B 并确认产品行为变化）。
- **验收**：窗口缩到最小宽 1040/1024 及 1100 测试，布局正常无横向溢出；`grep` 确认无 `max-width` ≤980 的规则；`npm run build`、typecheck、`npm test`。证据：audit §2.5 行 109-115。

#### B7（P1，**禁删**）已接线但被 reduce 停用的动效
- **事实**：本机 Electron 实测 `prefers-reduced-motion: reduce === true`，这些动效**不是没接线**；模拟 `no-preference` 后光晕 `glow-breathe 6s` / `glow-spin 12s` 与 520ms 胶囊形变均立即恢复（audit §1.1 行 17-23）。
- **涉及（来自 audit §1.2 行 25-44，styles.css 行号）**：光晕旋转/呼吸（7353-7413，reduce 7439-7452）；LLM 监控胶囊形变（713-772，reduce 760-775、940-950）；拆分运行胶囊（7524-7624，reduce 7612-7623）；生成胶囊（7664-7778，reduce 7766-7777）；设置测试连接/检查更新胶囊（7789-7979，reduce 7964-7978）；资产详情抽屉（`.assetdetail` 2154-2181，reduce 2183-2187）；视觉细节抽屉（7463-7473，reduce 7490-7492）；侧栏开合（`.rail` 189-247，reduce 366-371，120ms 非取消）；运行脉冲（`.llmmon__dot--live` 680-683/941、`.splitrun__stage--running .splitrun__stage-dot` 4259-4261/4460、`.taskcard__status--running::before` 5601-5607/5616）；生成中舞台流光（`.canvas__empty--hold` 5042-5057/5060）；卡片/面板入场（`.projcard__panel`、`.projcard__confirm` 7254-7264/7301-7306；`.stylepop` 6630/6702）；资产忙圈 `.assetbusy__ring`（2126-2133/2148，reduce 下改为 2.4s 慢转，与规范"减少动效旋转停止"不一致，需在 Q6 决定）。
- **动作**：**不删**。默认保持 reduce 规则；验收时用 DevTools 协议 `Emulation.setEmulatedMedia` 模拟 `prefers-reduced-motion: no-preference` 截一组形变/光晕证据，再在 reduce 下截一组。若 Q6 用户选"放宽关键动效"，只改指定的 1–3 处（如胶囊形变/侧栏用 200–240ms 而非 0ms），并同步 `agent-rules/ui-design-spec.md` §8（行 142-184）/§9（行 185）；同时核对 `components/useCapsuleMorph.ts:15-18` 的 `MORPH_IN_MS=520 / MORPH_OUT_MS=360` 与 `theme.css:16-19` token 是否重复，统一来源。
- **另**：`LlmStreamMonitor` 等 5 处 `useCapsuleMorph` 接线位置见 audit §3 行 116-124（已确认有接线，勿误删）。

#### B8（P2）预览与产品 reduce 策略对齐
- audit §4 行 125-144：`design/ui-refresh/preview.html` 自身（约 476 行附近）在 reduce 下全局禁用所有 transition/animation，而产品是逐条覆盖；实施 P1 后按同一份 reduce 策略统一（预览仅原型，可不改；但若改需注明）。
- 预览承诺但产品未接线的 9 项清单（audit §4 表格）即 P1–P5 的实施核对表，实施时逐项打勾，避免"预览有、产品没生效"。

---

### 工作流 C：跨项目界面约定接入（来源 SharedContent 四份文件）

> 只读参考：`C:/Users/Holly/Documents/Palace/SharedContent/` 下 `跨项目界面共享方案.md`、`界面设计约定.md`（v1，2026-12-19）、`ui-token-manifest.json`、`tools/check-ui-contract.mjs`。**本次没有改动它们。**

#### C1（P2，依赖 Q13）Starmix 侧接入（方案里 P1 任务）
- **新增文件**（目录已存在，不涉及新目录登记；新测试文件必须进 package.json）：
  1. `scripts/test/ui-contract.config.json`
     - 必填：`project: "starmix"`、`contractVersion: 1`
     - `themeFiles: ["src/renderer/src/theme.css"]`
     - `roleTokens` 可省略（脚本在 `config.roleTokens || projectDef.roleTokens` 时回退到 `ui-token-manifest.json` 的 starmix 映射）；若显式写则与清单保持一致（24 角色：`surface.page=--bg-base`、`surface.card=--bg-raised`、`surface.floating=--bg-elevated`、`surface.sunken=--bg-sunken`、`text.ink=--ink`、`text.muted=--ink-2`、`text.quiet=--ink-3`、`line.edge=--line`、`line.rule=--line`、`accent.base=--accent`、`accent.strong=--accent-strong`、`accent.soft=--accent-soft`、`state.success.base=--ok`、`state.success.soft=--ok-soft`、`state.success.ink=--ok`、`state.warning.base=--warn`、`state.warning.soft=--warn-soft`、`state.warning.ink=--warn`、`state.danger.base=--danger`、`state.danger.soft=--danger-soft`、`state.danger.ink=--danger`、`focus.base=--accent`、`shadow.surface=[--shadow-1,--shadow-2]`、`shadow.floating=[--shadow-3,--shadow-pop]`）。P1 改值不改名后这份映射仍成立。
     - `colorAllowPaths: ["src/platform/core/theme.ts", "src/features/canvas/renderer/theme-colors.ts"]`（**先实测**：核查 `src/features/canvas/renderer/` 是否存在合法颜色文件，按实际加白名单，别照抄方案里的旧路径）
     - `rawColorBaseline`：接入时用脚本 INFO 输出实测后登记（`test:theme` 已保证 `src` 下 CSS/TS 几乎无裸色，预期 0 或极少；以实测为准）
     - `tailwindColorBaseline`：接入时实测登记（方案估计存量 6 行、分布在 3 个画布 TSX；以实测为准），只拦新增
     - `scanRoots: ["src"]`；`scanExtensions` 默认即可（.css/.ts/.tsx/.js/.jsx/.mjs）。
  2. `scripts/test/test-ui-contract.mjs`（新增测试入口）
     - 定位共享目录：优先环境变量（如 `STARMIX_SHARED_CONTENT`），否则仓库根上一级 `../SharedContent`（本机即 `C:/Users/Holly/Documents/Palace/SharedContent`）；找不到 `tools/check-ui-contract.mjs` 时打印 SKIP 并以 0 退出（与检查脚本自身约定一致，独立克隆/别的设备不误红）。
     - 调用 `node <shared>/tools/check-ui-contract.mjs --check --project <仓库根> --config scripts/test/ui-contract.config.json`；非 0 退出即失败；默认不加 `--strict`（允许版本落后 WARN；v1 与清单一致时不会 WARN）。**不要**把绝对路径写死进脚本。
  3. `package.json`：新增 `"test:ui-contract": "node scripts/test/test-ui-contract.mjs"`；并加入 `"test"` 链（建议放在 `npm run test:theme` 之后、`npm run test:structure` 之前）。
  4. 指引文档：
     - `AGENTS.md` 准则 2（界面前读规范那条）补一句：跨项目默认参考 `C:/Users/Holly/Documents/Palace/SharedContent/界面设计约定.md`，与项目规范冲突时按 `ui-design-spec.md` 登记例外；可用相对 `../SharedContent/界面设计约定.md` 表达。
     - `agent-rules/ui-design-spec.md` §0（行 5-14）补「与共享约定的关系」；P1 落地时同步 §1 token 表（行 15-97）与仍写旧值的尺寸/圆角/动效条目（§3 行 105、§4 行 111 侧栏 224/60、§5 行 118 按钮圆角 8/尺寸 28/34/32、§8 行 142），并在 §12 变更记录（行 212）追加日期行；§11 反例清单检查与新 token 是否冲突。
     - 是否也改 `Palace/AGENTS-common.md`（方案 P1 表里提到）：**属 Starmix 外的文件**，未获用户授权不要改；需要时写进交接/请求。
- **验收标准**：`npm run test:ui-contract` 输出 24 角色全部 PASS 与版本 PASS（以及裸色/Tailwind 基线 PASS），退出码 0；临时在某个 CSS/TSX 加一行裸色或 Tailwind 色类应 FAIL，移除后恢复（自测后 `git status` 确认无残留）；`npm test` 包含该检查且全绿；无 SharedContent 目录时打印 SKIP 退出 0。
- **验证命令**：`node ../SharedContent/tools/check-ui-contract.mjs --check --project . --config scripts/test/ui-contract.config.json`（先手动实测定基线）→ `npm run test:ui-contract` → `npm test`。
- **依赖/时机**：可先于 P1 接入（锁存量基线），P1 落新 token 后再跑一遍（若新增/删除共享 token，同步 `test-theme.mjs` 与映射清单）。

#### C2（P3，需 Q14 授权；**不得擅自改 SharedContent**）待回写 SharedContent 的冲突清单
现状冲突（plan.md §2.3 行 100-109）：
- `SharedContent/界面设计约定.md`：
  - §11「Starmix（适配）」仍写「暖琥珀、双主题、流体胶囊形变、弥散光晕…保留；卡片 12px 圆角」→ 需改为新方向（渐变底、玻璃卡 18–21px 圆角、紫靛强调、浅色+墨夜、高密度与侧栏壳层/画布/触感动效仍为定位保留）。
  - §10 反例第 1 条「给 Starmix 硬套浅色/紫色/暖纸底」与用户 2026-12-19 新决定（与 Inkstone 渐变色/卡片质感统一风格）**直接冲突** → 需重写该反例（可改成「无视项目定位照搬写作台布局/硬套在线字体」等仍成立的反例）。
  - §1/§2 括注、§13「待逐步对齐」、§14 变更记录（追加来源与版本）。
- `SharedContent/ui-token-manifest.json`：
  - `projects.starmix.mayAdapt` 里的「卡片 12px 等圆角取整」「品牌色与双主题色值」与 `notes` 描述需按新方向改（`品牌色` 改为紫靛系等）；`mustAlign` 不变；`roleTokens` 的 24 个 token **名不变**（plan.md 已确认沿用），只核对 `accent.soft=--accent-soft` 等仍存在；`contractVersion` 是否 +1 由用户/SharedContent 流程按 §12 决定。
- `SharedContent/跨项目界面共享方案.md`：§1 第 3 点与 §3.2 的 Starmix「暖琥珀 / 卡片 12px」描述、§6 的 P1 任务状态（接入后更新）与「本机路径」相关说明。
- 回写流程按《界面设计约定》§12；改完需要记录在 Starmix 侧交接/提交说明中。**若用户未授权**：只在完成报告里列「已发现但未改 SharedContent」。

---

### 工作流 D：Starmix 仓库其他待办（主动盘点，均有出处；默认不并入本轮，Q15 决定）

#### D1（P3）云接入规划：`docs/plans/cloud-integration.md`
- 状态（行 3-4）：部分已决（§9 第 3、4 条），**P1 暂缓**（等 asset/creation-canvas 改动落地），未改代码。文档里 `creation-canvas` 等旧路径已因结构改名失效（实际为 `src/features/canvas/`；实施前先核对 `src/features/canvas/main/` 下的输出写入点，别照抄旧路径）。
- 待办：
  1. **P1 白名单 + outbox + 上报客户端**（行 319-327）：投影函数、`cloud_outbox` 迁移（建议 0034）、状态机与退避、对桩 HTTP 客户端；先接成片与出图。验收含新增 `scripts/support/cloud-stub.mjs`、`scripts/test/test-cloud-report.mjs` 并挂进 `package.json` 的 `test`；断言与手工步骤见文档。
  2. **P2 画布补 jobs 行 + 资产路径修正**（行 328-336）：`beginAiCanvasJob/finishAiCanvasJob` 写 jobs，画布存资产带真 job id（修 `asset_images.job_id = ai-canvas-<uuid>` 外键隐患，行 111-113）。本机可验。
  3. **P3 公网更新分发**（行 337-346）：需域名/证书或对象存储；验收 4 条。
  4. **P4 服务端 generations**（行 347-357）：等服务器；验收 6 条。
  5. **P5 密钥托管**（行 358-365）：等服务器；验收 4 条。
  6. **§7.1 备份含 secrets.json 与全部 prompt**（行 279-287）：§9 决策 #6「单独立项」；最小中间态＝备份对话框加「包含 API 密钥」勾选默认不勾。
  7. **§7.2 `data/logs/ai-canvas` 不进备份也不进重置清单**（行 289-296）：§9 决策 #7「进 + 保留上限，单独一次提交」。
  8. **§9 #9 追加 ADR**（行 369-378）：记录 ADR #205「计费日志已定不做」的反转（本次未改 `docs/decisions/adr.md`）。
- 禁止：本阶段不要真实调用云服务/模型；P1/P2 只在本机用桩和隔离数据验收。

#### D2（P3，需用户逐条批准）借鉴台账待批条目：`docs/plans/borrowed-ideas.md`
- **COCO-41（参考资料分层装载，待批）**：行 281、307-313、398。动作：批准后才进开发（`skill.json` references 数组、工作台资料页签、加载器约 150 行）；未批不动。2026-12-03 盘点（行 398）明确「仍待批，本轮不涉及」。
- **COCO-42（成稿 composer，待批）**：行 281、314-320、398。成本 3–4 天（composer 槽位、`videogen` 拼装路径、`PROMPT_LIMIT` 到 8000），等武戏拆镜效果验证后再动。
- **COCO-47 / 48 / 49 / 50 / 51（2026-12-03 待审批 5 条）**：行 411-420。建议顺序（行 464 附近）**50 → 47 → 48 → 49 → 51**：50 最便宜且纯确定性检查（台词预算/逐镜覆盖，建议 warn 级）；47 是模块注册表；48 逐段命中与合批约束；49 预设待 47/48 稳定；51 快剪与现行固定镜数/DB CHECK 冲突，建议暂不立项。文档注明 47/48 若要验证模型遵循需真实付费探针（**先经用户批准**，本轮不做）。每条仍须逐条批准才能进入开发。
- **文档漂移**：`docs/proposals/asset-refs.html`（COCO-34–37 四条）在台账中已全部 ✅（COCO-36 于 2026-11-07 批准，见台账行 214），但 `docs/README.md:39` 仍标「待批」；该 HTML 属历史提案，建议改状态或归档（见 D6）。

#### D3（P3，持续规划）拆镜机制后续：`docs/plans/shot-splitting-mechanism.md`
- 状态（行 6）：执行中。已落地 1–4 批（来源快照、事实规划、按连续场景/完整事件组段、相邻前集有据承接与失效传播）。
- 尚未实施（行 177-180、227、252-255）：
  - 按场景/事件重新组段与负荷驱动容量建议（部分已由第三/四批推进，逐条核对后只保留确实未做的）；
  - 非相邻前文/整本小说检索、跨集角色身份消歧、用户设定知识库；
  - 持物、姿态、朝向、空间关系等结构化状态图（当前起止状态仍为确认文本）；
  - 依赖失效的逐事实字段精细影响分析；人工修改后的完整重新语义审核门槛（独立语义审阅已于 2026-11-10 整体移除，**不要重新打开**）；
  - 精细时长模型、信息不足时镜头节奏策略；固定 5/7/10 镜与单镜 2–4 秒约束仍保留；
  - 规划分析目前可取消但尚非可恢复的独立后台任务；真实模型准确率/漏报误报评估仍待开展（需真实付费模型，须用户批准）。
- 证据：行 177-180（第一批遗留）、行 227（第三批能力边界）、行 252-255（第四批能力边界）。

#### D4（P3）文件结构三期（域内分层）：`docs/plans/file-structure.md` §8 三期（行 299-304）
- 现状证据：`docs/README.md:35` 仍写「已落地五区改名、契约下沉与装配/自检归位；**三期大文件拆件待续**」；提交 `04405de` 已拆资产/成片/拆镜三个大界面（当前 `AssetWorkspace.tsx` 约 1105 行；`CanvasView.tsx` / `SplitDialog.tsx` 已是薄转发文件，见实际文件）。
- 待办（按方案 §8 三期原口径逐项核对后实施）：`storyboard/main` 五层、`film/main` 四组；剩余大文件按截面拆件；`scripts/test` 里单环测试归位到各环 `test/`；每个环 `test/` 入口进 `package.json`；验收：`npm test` 全绿 + 三条环页面手验。
- 可延后（§9 行 306-311）：`platform/render` 拆 `llm/jobs/skills`（约 28 个文件引用）；`platform/core` 按"存/环境"再拆（43 个文件引用，收益低于风险）。建议放到三期之后单独一笔。
- §10 的未接线登记 1–3 已由提交 `c14ebb5` 与现状处理（`src/renderer/src/components/ui/` 只剩 `confirm-dialog.tsx`；`components.json` 不存在；`test-theme.mjs` 白名单只剩 `src/platform/core/theme.ts`）——**不是待办**，只需在同步文档时注明已清。

#### D5（P3，需用户批准）AI Canvas 整窗嵌入遗留：`docs/plans/ai-canvas-embed.md`
- 文档头（行 4）写「状态：Phase 8 完成」，正文实际记录到 Phase 13（行 390+）——状态描述滞后；`docs/README.md:23` 仍写「执行中，Phase 0 已通过」——滞后。
- 仍待人工确认（行 330，Phase 8 验收）：**真实图片 / 视频预设各生成一次，以及真实 H3 模型转化**（需要用户批准消耗配额）。未批准前不要跑真实模型。
- 其余历史风险/待确认表（行 404-418）为约束记录（许可证仅内部使用、上游固定提交、双套模型不复制、体积等），不是本轮待办。
- 文档内多处引用旧路径 `src/features/creation-canvas/...`（已被 `05c8923` 收为 `src/features/canvas/`），编辑前先核实实际路径。

#### D6（P2/P3，纯文档同步）文档状态漂移清单
| 文件:行 | 现在写的 | 实际（证据） | 动作 |
| --- | --- | --- | --- |
| `docs/README.md:25` | ai-canvas-external-asset-autosave「**待修**，未改代码」 | 文档自身 `ai-canvas-external-asset-autosave.md:3-11`：**已修（2026-12-05，方向 A）** | 改为已修 + 日期 |
| `docs/README.md:33` | ui-redesign「待批」 | `ui-redesign.md:3`：**已实施（Phase 0–8）**；且本轮新方向（design/ui-refresh）将再次重构 | 改为已实施（旧暖琥珀版），并注明由 `design/ui-refresh/` 新方案接续 |
| `docs/README.md:23` | ai-canvas-embed「执行中，Phase 0 已通过」 | 文档正文已到 Phase 13，头写 Phase 8 完成 | 更新为当前阶段状态 |
| `docs/README.md:39` | asset-refs.html「四条待批建议 / 待批」 | 台账 COCO-34–37 全部 ✅（`borrowed-ideas.md:214` COCO-36 于 2026-11-07 批准） | 改状态或归档到 `docs/archive/` |
| `docs/README.md:38` | releases 列表含 `0.1.3.5` | `docs/releases/` 只有 0.1.3 / 0.1.3.1 / 0.1.3.2 / 0.1.3.4（4 个文件） | 补文件或删列表中的 0.1.3.5（问用户哪个为准） |
| `docs/README.md:35` | file-structure「三期大文件拆件待续」 | 与 D4 实施进度对齐 | 随 D4 完成后更新 |
| 多份 `docs/plans/*.md` | 旧目录 `src/features/split/`、`src/features/creation-canvas/`、`src/shared/`、`src/main/` 等 | 现状为 `writing/`、`storyboard/`、`assets/`、`film/`、`canvas/`、`platform/` 等（`05c8923`/`04405de`） | 编辑到哪篇顺手改到哪篇，不要全局盲替换；技术历史记录保留时加「当时路径」说明 |

#### D7（约束备忘，不强制待办）架构已知债务：`docs/architecture/README.md`「已知债务」1–3
1. `canvas/renderer/` 由 vendor 独立 `tsc -b` 负责类型检查，根 `npm run typecheck` 排除它（两套 React Flow/Tailwind 不能合并编译）；P5 动 vendor 时需单独跑 vendor 类型检查（按其 README/PINNED）。
2. `db/migrations/0032_storyboard_format_v2.sql` 是已应用破坏性迁移，不能回改；后续迁移只增不删。
3. 文/镜合并成 `writing/` 后存在子域双向依赖，结构回归的成环检查不能升到环粒度；不要试图"修"这个检查。

---

## 5. 环境与运行手册

### 5.1 本机（当前筹备机）路径
- 仓库：`C:/Users/Holly/Documents/Palace/Starmix`
- Node：`C:\Program Files\nodejs\node.exe`（v26.15.0）；npm：`C:\Program Files\nodejs\npm.cmd`（11.21.3）
- 另一台设备：按 `README.md` 首次装依赖——`npm ci --ignore-scripts --no-audit --no-fund`（**必须带 `--ignore-scripts`**）、`npm run prepare`、`node node_modules/electron/install.js`、`npm run canvas:build`（首次可能联网）。先 `where node` / `where npm` 确认路径，再改上文命令里的绝对路径。

### 5.2 命令与用途（已从 `package.json` 核实）
| 命令 | 作用 / 注意 |
| --- | --- |
| `npm test` | 全量：`version:check` + `test:version`/`test:novel`/`test:skill-extensions`/`test:split`/`test:video`/`test:presets`/`test:canvas`/`test:brief`/`test:reset`/`test:backup`/`test:data-layout`/`test:comfy`/`test:llm`/`test:asset-image`/`test:asset-boundaries`/`test:modes`/`test:checks`/`test:paths`/`test:theme`/`test:structure` + `db:verify`。纯 Node 回归，不启动真实 Electron 窗口（部分用 mock/stub）；新测试必须进此链 |
| `npm run test:theme` | 双主题回归：浅/深同名 token + 扫描裸色（`scripts/test/test-theme.mjs`）；P1 改 token 后必跑 |
| `npm run test:structure` | 目录表（`docs/architecture/README.md` structure 区块）与磁盘对账；pre-commit 钩子只跑它；新测试文件不需登记，新目录才需要 |
| `npm run typecheck` | `tsc --noEmit` 两份（node + web）；**不包含** `src/features/canvas/renderer/` |
| `npm run build` | `npm run typecheck && electron-vite build`（产物 `out/`） |
| `npm run dev` | 开发运行（缺画布产物会自动构建一次） |
| `npm run canvas:build` | 构建 `vendor/ai-canvas` → `resources/canvas/`（P5 必用；首次需联网装 vendor 依赖） |
| `npm run test:theme-ui` | `scripts/qa/qa-theme.mjs`：真实 Electron + preload + IPC，自建 `.tmp/theme-qa-*` 隔离数据（`STARMIX_DATA_DIR` 与 `userData` 均隔离，seed 演示数据）；**先 `npm run build`**，超时 60s |
| `npm run test:asset-ui` / `test:asset-electron` / `test:import-electron` / `test:split-electron` / `test:comfy-electron` | 其余 Electron QA（`scripts/qa/qa-*.mjs`），同样自建隔离目录、需要先 build 与 Electron 二进制。**不要对真实数据目录运行**；如脚本涉及真实外部服务先看脚本头部说明，不跑付费/联网路径 |
| `node scripts/qa/qa-canvas-home-electron.mjs` | 画布首页 QA（package.json 无独立别名，直接 node；先 build；用隔离目录） |
| `npm run test:ui-contract` | **接入后新增**（C1），调用 SharedContent 检查脚本；SharedContent 不存在时 SKIP |
| `npm run db:verify` 等 | 已包含在 `npm test`；不要指向真实数据目录 |

### 5.3 隔离与安全运行要点
- 需要跑应用/QA 时确保 `STARMIX_DATA_DIR` 指向临时目录（如 `.tmp/...`），且 Electron `userData` 也隔离；截图/产物放 `.tmp/` 或 Starmix 的 `design/ui-refresh/shots/impl/`（Starmix 内），不要写进 SharedContent/Inkstone。
- 不跑真实模型/联网：本文件不要求运行任何付费探针；`npm run canvas:build` 首次安装 vendor 依赖若要联网，先问用户。
- 运行结束检查 `git status --short`，确认没有把 `.tmp`、截图以外的临时脚本或改动带进仓库。

---

## 6. 已有产物索引（全部在 `design/ui-refresh/`，未跟踪）

| 文件 / 目录 | 内容 | 用途 |
| --- | --- | --- |
| `plan.md` | 界面风格重构方案（约 29KB）：现状诊断、与 Inkstone 对齐表、浅色/墨夜 token 全表（§2.1/2.2）、与 SharedContent 关系（§2.3）、逐页保留/重排（§3.0–3.8）、控件规范摘要（§4）、P1–P5 阶段与改动范围（§5，行 197 起）、截图索引（§6）、待拍板 5 项（§7，行 236 起） | 实施主依据 |
| `preview.html` | 可交互预览（约 120KB）：改前/改后/并排对比、浅色/深色、九个页面（含画布内可点） | 视觉对照/取色/规范一览 |
| `compare.html` | 同尺寸改前/改后对照页（8 组 + 规范一览） | 验收对照 |
| `unwired-visual-audit.md` | 视觉/动效未接线与未生效审查（约 21KB）：实机核对（reduce 停用清单 §1）、真实未接线项 §2.1–2.5、已接线勿删清单 §3、预览未接线清单 §4、处理顺序 §5、验证记录 §6 | 清理/整改依据 |
| `shots/before/*.png` | 改前真实运行界面截图：`01-home`、`02-script-novel`、`03-script-screenplay`（剧本稿空态备用）、`04-assets`、`05-shots`、`06-canvas`、`07-tasks`、`08-settings`、`09-board` | 改前基线 |
| `shots/after/*.png` | 改后预览渲染截图（1600×900）：`home`、`script`、`assets`、`shots`、`film`、`tasks`、`settings`、`kit`（规范一览）；`board.png`（1920×1009） | 目标样式 |
| `shots/after/dark/*.png` | 深色「墨夜」9 页截图：`home`、`script`、`assets`、`shots`、`film`、`tasks`、`settings`、`kit`、`board` | 深色目标样式 |
| `shots/preview-after.png`、`shots/preview-split.png` | 预览界面截图 | 预览核对 |
| `HANDOFF.md` | 本文件 | 交接入口 |

历史/旧轮产物（**不是本轮依据**，不要混用）：`design/ui-redesign/`、`design/ui-compare/`、`design/ui-baseline-true/`（旧暖琥珀主题的对比与截图）；`design/sidebar-motion.html` / `sidebar-motion-freeze.png`、`design/icon/`、`design/nav-icons/`、`design/wuxi-src/`、`design/novel-split-reference/` 等为更早设计/资料。

参考文档（不在 Starmix 内，只读）：
- `C:/Users/Holly/Documents/Palace/SharedContent/跨项目界面共享方案.md`（路线 C、P0 已完成、P1 接 Starmix 方案与验收、§8 待确认）
- `C:/Users/Holly/Documents/Palace/SharedContent/界面设计约定.md`（v1 约定：§1 适配规则、§6 尺度、§7 语义角色、§11 Starmix 现状、§12 回写升级流程）
- `C:/Users/Holly/Documents/Palace/SharedContent/ui-token-manifest.json`（24 角色与 starmix 映射）
- `C:/Users/Holly/Documents/Palace/SharedContent/tools/check-ui-contract.mjs`（只读检查脚本：`--list` / `--check` / `--self-test`）
- `C:/Users/Holly/Documents/Palace/AGENTS-common.md`（跨项目通用底线：隔离数据、不建分支、不留未接线代码等）

---

## 7. 本次未做 / 未验证事项（接手者须知）

- 本文件只新增了这份交接文档；**没有运行** `npm test`、`npm run build`、QA 或安装依赖（筹备任务只读）。§5 的命令来自 `package.json`、`README.md` 与脚本头部说明，接手后先以本机实测为准。
- 审查报告（audit）的结论与行号是 2026-12-19 只读实测/静态扫描结果；本文件抽查了 `.notice--danger`（6915-6923）、`.badge--active`（1059、6839）、`.assetedit__foot`（2940）、`max-width: 980px`（3120）、`AssetDetailPanel.tsx:238-241`、`styles.css` 的 17 个 reduce 媒体查询等，均对得上；其余逐条未在写作时重跑。改代码后行号会漂移。
- `vendor/ai-canvas` 内部样式没有逐类审计（audit §6 只核实入口未 import `theme.css`）；P5 前需单独读 vendor 结构和 PINNED/构建说明。
- 本轮没有检查 SharedContent 外的其它项目（Inkstone 等），也没有修改任何用户数据。
- 另一台设备上 SharedContent 可能不存在或路径不同：C1 的测试必须按「找不到就 SKIP」实现，不能写死本机绝对路径。
- 设计稿色值对比度（WCAG AA）未由本文件重新计算；P1 落地时按 `ui-design-spec.md` §9 与约定 §9 实测对比度。
