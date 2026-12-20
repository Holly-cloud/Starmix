# Starmix 视觉 / 动效未接线与未生效代码审查

> 审查日期：2026-12-19。**只读审查**：未改 Starmix 产品源码与用户数据；运行验证使用任务目录内的隔离数据目录（`STARMIX_DATA_DIR` 指向临时目录，`userData` 亦隔离），未触碰正式数据。
>
> 范围：`src/renderer/src/theme.css`、`src/renderer/src/styles.css`、`src/renderer/src/components/*`、`src/renderer/src/panes/*`、`src/features/{writing,assets,storyboard,film}/renderer`、`src/main/window.ts`、`src/features/canvas/renderer/entry.tsx`，以及 `design/ui-refresh/` 预览承诺。`vendor/ai-canvas` 独立画布 UI 只查了入口样式接入，未逐类审查。

## 结论

1. **光晕、胶囊形变、侧栏开合等动效并非没接线**：源码与构建产物里都在，实时运行确认 DOM/CSS 生效、胶囊在 520ms 内从按钮矩形插值到面板矩形。它们在这台机器上「看不见」，首要原因是本机 `prefers-reduced-motion: reduce` 为 **true**（Electron 实测），触发 `styles.css` 里所有 `@media (prefers-reduced-motion: reduce)` 规则，把光晕旋转/呼吸、胶囊形变、资产抽屉滑动、运行点脉冲等停用或压到 0–120ms。把媒体特征模拟为 `no-preference` 后，`glow-breathe 6s`、`glow-spin 12s` 与 520ms 胶囊形变立即恢复。
2. **存在真实未接线的视觉代码**：最明显的是 **6 处错误提示使用 `notice notice--error`，但 `styles.css` 只有 `.notice--danger` 没有 `.notice--error`**，错误块于是显示成琥珀色警告样式；另有 12 组已无 JSX 引用的死样式、9 个 JSX 里挂了但 CSS 无定义的钩子类、10 组因窗口最小宽度 1024/1040 永远进不去的响应式断点，以及未消费的 token。
3. **`design/ui-refresh/preview.html` 承诺的新视觉（渐变底、玻璃卡、紫靛强调、墨夜、胶囊顶栏等）目前在源码中尚未接线**，这是设计提案「未改产品源码」的预期状态，不是死代码。实施 P1–P5 时应把令牌、外壳、画布窗口和动效开关一起接线。

---

## 1. 真实运行核对：动效是被 `prefers-reduced-motion` 停用，不是没接线

### 1.1 环境证据

- 真实 Electron（Starmix 构建产物 `out/`，隔离数据目录）中 `matchMedia('(prefers-reduced-motion: reduce)').matches === true`，`(prefers-color-scheme: dark) === false`。
- 在资产页选中资产后实测 `.assetstage`：`.glow__halo` `animation-name: none`、`opacity: 0.35`；`.glow__spin` `animation-name: none`。
- 通过 DevTools 协议把 `prefers-reduced-motion` 模拟为 `no-preference` 后：`.glow__halo` → `glow-breathe 6s`、`.glow__spin` → `glow-spin 12s`；点击顶栏「LLM 输出」后 `.llmmon__pop` 的宽高在 0–620ms 采样中由 96×34 → 218×61 → 437×108 → 548×132 → 560×135，`transition-duration: 0.52s`，相位 `in → open → settled`。
- 切回 `reduce` 后同一操作 80ms 内直接到 560×135，`transition-duration: 0.12s`（只有淡入，没有几何形变）。
- 源码注释也记录了这台机器的状态：`styles.css:362-366`「结果这台机器（reduce = true）…」。

### 1.2 被 reduce 规则关掉的动效（全部已接线，非未接线）

| 动效 | 规则位置（`src/renderer/src/styles.css`） | reduce 下实际结果 | 用户可见影响 |
| --- | --- | --- | --- |
| 光晕旋转 / 呼吸 | 7353-7413；reduce 7439-7452 | `.glow__spin`、`.glow__halo` `animation: none`；halo 固定 `opacity: .35` | 有静态淡光，无流光/呼吸；视觉上近似「没生效」 |
| LLM 监控胶囊形变 | 713-772；reduce 760-775、940-950 | `--morph-dur: 0ms`，只做 120ms 淡入；实测 80ms 到终尺寸 | 展开是瞬变，不是 520ms 形变 |
| 镜 · 拆分运行胶囊 | 7524-7624（reduce 7612-7623） | 形变时长 0ms，内容 120ms 淡入 | 从「开始拆分」到运行面板是瞬切 |
| 画 · 生成胶囊 | 7664-7778（reduce 7766-7777） | 同上 | 生成进度胶囊瞬切 |
| 设置 · 测试连接 / 检查更新胶囊 | 7789-7979（reduce 7964-7978） | 同上 | 瞬切 |
| 资产详情抽屉展开 / 收起 | `.assetdetail` 2154-2181；reduce 2183-2187 | `.assetdetail`、`.assets` 的 width/padding/opacity 过渡为 `none` | 点资产时右侧详情直接出现，没有从右缘推出 |
| 视觉细节抽屉入场 | `.dialog--drawer` 7463-7473；reduce 7490-7492 | `drawer-in` `animation: none` | 抽屉直接出现 |
| 侧栏开合 | `.rail` 189-247；reduce 366-371 | `--rail-dur` 从 320ms 改为 120ms，并非取消 | 能开合，但非常快、像瞬切 |
| 资产 / 任务运行脉冲 | `.llmmon__dot--live` 680-683 / 941；`.splitrun__stage--running .splitrun__stage-dot` 4259-4261 / 4460；`.taskcard__status--running::before` 5601-5607 / 5616 | 三处 `animation: none` | 运行中不再有脉冲点，只剩静态色块 |
| 生成中舞台流光 | `.canvas__empty--hold` 5042-5057 / 5060 | `animation: none` | 舞台为静态渐变占位 |
| 卡片 / 面板入场 | `.projcard__panel`、`.projcard__confirm` 7254-7264、7301-7306；`.stylepop` 6630 / 6702 | `animation: none` | 首页改名/删除面板与风格浮层直接出现 |
| 资产忙圈 | `.assetbusy__ring` 2126-2133 / 2148 | 不是关掉，而是改为 2.4s 慢转（与规范「减少动效旋转停止」不一致） | 仍持续转圈 |

**判断**：这些不是「未接线」。是否保留这种全局让步需要在产品上拍板。若希望保留形变/光晕的空间提示（侧栏已这样处理），只能在个别关键动效上放宽 reduce 策略，并同步 `agent-rules/ui-design-spec.md §8`；若坚持规范，则应在 Windows 打开「显示动画」后再验证，否则这台机器上永远看不到它们。不要删这些代码。

---

## 2. 真正未接线 / 条件无效 / 被覆盖的视觉代码

### 2.1 资产主图台：`glow` 条件切换无效，光晕层始终渲染

- `src/features/assets/renderer/AssetDetailPanel.tsx:238-241`：`className={`assetstage${selectedGenerating ? ' glow' : ''}`}`，而 `glow__halo / glow__bloom / glow__ring` 三个子节点写在条件之外，始终挂载。
- `src/renderer/src/styles.css:7347-7351`：`.glow` 只声明 `position / border-radius / isolation`；真正的光晕外观在 `.glow__halo`（7353-7371）、`.glow__ring/.glow__bloom`（7373-7397）、`.glow__spin`（7399-7415），**都没有挂在 `.glow` 之下**。
- 运行实测：资产页选中资产（`selectedGenerating === false`）时，`.assetstage` 的 class 只有 `assetstage`（没有 `glow`），但 halo/ring/bloom/spin 节点全部存在并参与绘制。
- 后果：`selectedGenerating ? ' glow' : ''` 唯一实际变化是给舞台加 `isolation: isolate`（并重复设置 14px 圆角），**不能控制光晕出现与否**。按现写法光晕在主图台常驻；若原意是「只在生成中点亮」，现在没有生效。
- 裁切：`.assetdetail`（`styles.css:2154-2170`）带 `overflow: hidden`；实测 halo 矩形 x=558→1461，`.assetdetail` x=586→1494，左侧约 28px 外扩被裁掉。
- 用户可见影响：有（主图台光晕显示范围/时机与原意不一致；叠加 reduce 后只剩一层很淡的静态光）。
- 建议：先确认产品意图（`docs/plans/ui-redesign.md` §2.5 写的是「主图台光晕」，倾向常驻）。若常驻：给 `.assetstage` 固定加 `glow` 并去掉 `selectedGenerating` 条件；若只在生成中：把三层子节点也放进 `selectedGenerating` 条件内，或用 `.glow .glow__halo` 作用域。另给外层留出血位（去掉 `.assetdetail` 对 halo 的裁切，或把 `.glow__halo` 的 `inset` 收到不被裁切的范围）。

### 2.2 错误提示缺少 `.notice--error` 样式（真实可见）

- JSX 使用处（6 处）：`ShotsView.tsx:694`、`SplitFactEditor.tsx:87`、`SplitRunPanel.tsx:241`、`SplitRunPanel.tsx:339`、`dialog/ReviewNotices.tsx:58`、`dialog/ReviewNotices.tsx:97`。
- 样式表：`.notice` 基类（`styles.css:3445-3469`）是 `--warn` / `--warn-soft` 的琥珀色；危险变体只有 `.notice--danger`（`styles.css:6915-6923`）；**全文没有 `.notice--error`**。
- 后果：自动存入失败、来源问题、缺少规划段等错误全部显示成「警告」样式（琥珀边/底），与危险语义不一致。
- 用户可见影响：**有**（错误状态区分度下降）。
- 建议：在 `styles.css` 补 `.notice--error`（复用 `.notice--danger` 的 `--danger` / `--danger-soft`），或把 6 处 JSX 统一改为 `notice--danger`。优先接线。

### 2.3 已无任何生产 JSX 引用的死样式（建议删除）

逐项已在 `src` 的 `tsx/ts` 里检索不到类名（动态模板里也无对应拼接）：

| 选择器 | 行号（`styles.css`） | 原本用途（从命名/上下文推断） | 未生效原因 | 用户可见影响 | 建议 |
| --- | --- | --- | --- | --- | --- |
| `.badge--active`（定义两次） | 1059-1062、6839-6842 | 徽标「当前」态 | 无任何 JSX 挂该类 | 无 | 删除（两处） |
| `.panel__note` | 1476-1481 | 面板底部说明 | 结构改版后无人使用 | 无 | 删除 |
| `.assetpanel--open` | 2619-2621 | 旧折叠面板展开态 | 详情面板已改顶部标签，JSX 只切换 `assetpanel--hidden` | 无（`.assetpanel` 默认已 flex:1） | 删除 |
| `.assetpanel__chev` | 2678-2682 | 折叠面板箭头 | 同上，箭头结构已移除 | 无 | 删除 |
| `.assetedit .fieldrow` | 2701-2703 | 旧编辑区行间距 | `AssetPromptPanel` 已改用 `.formrow` / `.formrow__lab` | 无 | 删除 |
| `.fieldrow` | 2870-2875 | 旧字段行 | 同上 | 无 | 删除 |
| `.assetedit__foot` | 2940-2947 | 旧编辑区底栏 | 生产 JSX 只用了 `.assetedit__footact`；仅 `src/features/assets/qa/prompt-regen.ts:152` 还在查 `.assetedit__foot .btn--primary` | 无；但会让 prompt-regen 自检选择器失效 | 删除 CSS；同时检查/修正 `prompt-regen` QA 选择器 |
| `.tag--accent` | 3392-3395 | 强调标签 | 仅 `tag--muted` 在用 | 无 | 删除 |
| `.shotcard__line`、`.shotcard__line--primary`、`.shotcard__line--primary .shotfield--grow` | 4176-4187（含 media 1100） | 旧分镜卡行布局 | 分镜卡改为参数胶囊后已无此结构（`7240ee8` 之后） | 无 | 删除 |
| `.content > * { max-width: 1040px }` | 995-999 | 内容列宽 | 被 6781-6784 的 1180px 覆盖 | 无（实际 1180） | 删除旧值或合并 |
| `.assetedit__prompt { min-height: 96px }` 部分 | 2746-2753 与 2755-2759 | 提示词框高度 | 共享规则给 96px，紧接着 2755 给 112px 覆盖 | 无（实际 112） | 合并 |

补充：`.projcard`（7136-7149）的 `transition` 包含 `box-shadow 0.15s`，但 `:hover`（7151-7154）把 `box-shadow` 仍设成同一个 `var(--shadow-3)`，这部分过渡永远没有变化；用户可见影响：无（只有边框颜色变化）。建议删掉 hover 里重复的 `box-shadow` 或换成真正的悬停阴影。

### 2.4 JSX 里挂了类名、但 `styles.css` 没有任何规则（样式钩子缺失）

| JSX 位置 | 类名 | 原意 | 现状 / 用户可见影响 | 建议 |
| --- | --- | --- | --- | --- |
| `components/LlmStreamMonitor.tsx:175` | `llmmon__trigger--live` | 流式进行中时给触发按钮高亮 | 样式表无此类；按钮仍靠 `.llmmon__dot--live` 与计数徽标提示。**影响小** | 若要高亮就补规则；否则删类名 |
| `features/assets/renderer/AssetImageGrid.tsx:111` | `assetmore__thumb` | 「更多」缩略图按钮专用样式 | 无规则；仍受 `.thumb.thumb--add` 约束，外观基本正常。**无实际影响** | 删除类名或补需要的覆盖 |
| `features/storyboard/renderer/dialog/ReviewList.tsx:175` | `shottable__cast` | 镜头表「出场」列样式 | 无规则；td 仍吃 `.shottable td`。**影响小** | 补列宽/换行或删除 |
| `features/storyboard/renderer/dialog/ErrorNotice.tsx:30` | `spliterror--timeout` | 网关超时专用变体 | 无规则；仍用 `.spliterror` 危险样式。**无/很小** | 若不需要变体就删除 |
| `features/storyboard/renderer/SplitFactEditor.tsx:44` | `splitfacts__grouping` | 连续场景分组说明块 | 无规则；标题与段落裸排。**轻微排版影响** | 补卡片/间距样式或删除 |
| `features/storyboard/renderer/SplitRunPanel.tsx:218` | `splitrun__stage-label` | 阶段胶囊里的文字标签 | 无规则；继承父级字号/颜色。**很小** | 删除或补 |
| `renderer/src/panes/update/index.tsx:527` | `updlg` | 本机发布更新弹窗的宽度变体 | 无规则；沿用 `.dialog` 默认宽。**轻微** | 补宽度规则或删除 |
| `features/film/renderer/canvas/WorkflowDialog.tsx:86-87` | `wfparams__node`、`wfparams__value` | 工作流参数表的节点名 / 值列 | 无规则；仍受 `.wfparams td` 约束。**影响小** | 补等宽/换行或删除 |

### 2.5 未定义 / 未使用的 token、失效媒体查询

- **引用了未定义 token**：`styles.css:544`（`.engineswitch`）、`styles.css:4550`（`.splitplan__extpanel`）使用 `var(--bg-soft, transparent)`，`theme.css` 与 `styles.css` 均未定义 `--bg-soft`。有 `transparent` 兜底，**用户影响很小**（引擎切换槽与外挂资料面板少一层底色）；建议改用现有 token（如 `var(--bg-sunken)` / `var(--bg-overlay)`）或补定义。
- **theme.css 已定义但没有任何 `var()` 消费**（搜索 `src` 与 `vendor/ai-canvas/src`）：
  - `--radius`（`theme.css:27`）；
  - shadcn 派生整块 `--background`…`--sidebar-ring`（`theme.css:43-73`）——主窗口未用；创作画布入口 `features/canvas/renderer/entry.tsx:3` 只 import `@canvas/index.css`（vendor 自带 token），**并未 import `theme.css`**，所以 `theme.css` 顶部「两个入口都会先 import 这个文件」与「画布与通用组件用」的注释已不成立；
  - `--media-scrim` / `--media-scrim-strong`（118-119、175-176）；
  - `--kind-image` / `--kind-video` / `--kind-asset-image` / `--kind-local-image`（122-125、178-181）；
  - `--surface-hover`（128、183）及由它派生的 `--sidebar-surface-hover`。
  - 用户可见影响：**无**（定义存在但没参与绘制）。建议：保留给即将落地的 P1 主题重构时一并用上；其余（`--radius`、`--surface-hover`）可删，避免继续误以为画布已接入。
- **永远匹配不到的响应式断点**：主窗口最小宽度 `src/main/window.ts:14 minWidth: 1040`，创作画布窗口最小宽度 `src/features/canvas/main/ai-canvas-window.ts:82 minWidth: 1024`。因此 `styles.css` 中 `max-width: 980 / 900 / 820 / 720 / 620 / 440` 的规则在应用窗口内不可能触发：
  - 980: 3120；900: 6721、6775；820: 7124；720: 6547、6844、7230；620: 1280、7230；440: 7130。
  - `max-width: 1060`（7118）只在主窗口 1040–1060、画布窗口 1024–1060 的窄带生效；`max-width: 1100`（1331、1801、3611、4167）只在 1040/1024–1100 生效。
  - 用户可见影响：**当前无**（因为进不去）；但若原本想支持窄窗口，这些排版永远看不到。建议：要么删掉 ≤980 的规则，要么把窗口 `minWidth` 下调到对应尺寸（需产品确认），否则属于无效代码。

---

## 3. 已确认「有接线」、不必按未接线处理的项（避免误删）

- 光晕三处 DOM 接线都在：`AssetDetailPanel.tsx:238-241`、`features/storyboard/renderer/dialog/RunCapsule.tsx:12-18 / 41-57`、`features/film/renderer/canvas/PreviewPanel.tsx:59-64`；`.glow__halo/ring/bloom/spin` 样式在 `styles.css:7347-7453`。问题见 §2.1（资产页条件）与 §1.2（reduce）。
- 胶囊形变 `useCapsuleMorph` 已接入 5 处：`LlmStreamMonitor.tsx`、`settings/index.tsx:85-99`、`update/index.tsx:64-115`、`film/renderer/canvas/index.tsx:74-77`、`storyboard/renderer/dialog/index.tsx:128-131`；实测 520ms 插值有效。注意 JS 里 `MORPH_IN_MS=520` / `MORPH_OUT_MS=360`（`useCapsuleMorph.ts:15-18`）与 `theme.css:16-19` 的 token 重复，改 token 时需同步。
- 8 个 `@keyframes` 全部有引用：`llmmon-pulse`、`assetbusy-spin`、`canvas-hold`、`task-pulse`、`projpanel-in`、`glow-breathe`、`glow-spin`、`drawer-in`；没有发现孤立的 keyframes。
- 弹窗/抽屉/确认框类完整：`overlay--drawer` / `dialog--drawer`（`AssetPromptDraftDialog.tsx:14-15`）、`overlay--confirm` / `dialog--confirm`（`components/ui/confirm-dialog.tsx:39-41`）均已接线。

---

## 4. `design/ui-refresh/` 预览承诺但产品源码未接线的项（待实施，不是 bug）

预览头部已标明「设计提案，未改产品源码」。以下为 P1–P5 实施时必须一起接线的清单，避免出现「预览看起来有、产品里没生效」：

| 预览承诺（位置） | 产品源码现状 | 建议 |
| --- | --- | --- |
| 五层径向+线性渐变底 `--mesh`（`preview.html:66-69, 93`；深色 `96-110`） | `theme.css` 无 `--mesh`；`styles.css:16-22` body 用 `var(--bg-base)` 平铺；`.stage::before` 渐变层未接线 | P1 在 `theme.css` 两块主题都补 `--mesh`，在主窗口壳层加背景层 |
| 半透明白卡 `--card: rgba(255,255,255,.45)` + 白边 + 两层柔影（`preview.html:73-80, 1179-1188`） | `theme.css:45,78-79` 把 `--card`/背景映射到不透明 `#fdfcfe`/`#ffffff`；卡片仍用旧 `--surface` 与 `--shadow-3` | P1 重写 `theme.css` 并同步 `styles.css:6796` 之后的玻璃面板组 |
| 紫靛强调色 `#50428b / #412f7e / #eadffb`、主按钮渐变 `--accent-grad`（`preview.html:72-74, 1195`） | `theme.css:92-93, 151-152` 仍是棕色 `#8a5a2b / #c69a6a`；`.btn--primary`（`styles.css:1032-1036`）是纯 `var(--accent)` 无渐变 | P1 换 token 并把 `.btn--primary` 接到 `--accent-grad` |
| 选中行淡紫三段渐变 `--sel-grad` + 白边（`preview.html:80, 237`） | 产品选中态仍是 `--accent-soft` + 左侧 3px 竖条（如 `.navitem--current` `styles.css:452-457`） | P1 定义 `--sel-grad`，统一侧栏 / 资产 / 段落当前态 |
| 居中胶囊玻璃顶栏 / 首页轻顶栏（`preview.html:211-240, 1289`） | `.topbar`（`styles.css:488-502`）是通栏条；`.homebar`（59-...）非胶囊 | P1 重写顶栏外壳（注意保留 `position: relative; z-index: 20`，规范 §4） |
| 侧栏 216px / 收起 64px（`preview.html:211, 237`）；240ms 过渡（`plan.md:193`） | 产品 `.rail` 224px / 60px（`styles.css:189-247`），时长 `var(--dur-base)=320ms`，reduce 下 120ms | P1 按定稿尺寸改，并同步 CSS 与 reduce 策略 |
| 深色「墨夜」新色板（`preview.html:96-110`） | 现有深色主题仍是旧暖金（`theme.css:133-190`） | P1 用预览深色 token 覆盖，保持 `test:theme` 两块同名 |
| 创作画布窗口与主窗口同一套渐变/玻璃卡（`preview.html:1131-1145, 1329-1332`） | 画布宿主 `features/canvas/renderer/entry.tsx:3` 只 import vendor `@canvas/index.css`，未接 `theme.css`；预览里的窗口顶栏/两段空态卡片只在 HTML 原型里 | P5 实施时一起接：宿主窗口换皮 + 决策如何向 vendor canvas 传主题 token |
| 动效规范「悬停/选中 120–200ms；尊重 reduced-motion」（`plan.md:193`） | 预览自身 476 行在 reduce 下也全局禁用所有 transition/animation；产品是逐条覆盖 | 实施时按同一份 reduce 策略统一，避免预览与产品表现不一致 |

**与本次界面重构评审的关系**：以上均属于「正在评审的界面重构」范围；产品源码尚未开始实施。评审通过后，P1 换 `theme.css` + 外壳时，应把 §2.3 的死规则清理、§2.4 的缺失钩子、§2.1 的资产光晕一起处理；§2.2 的 `notice--error` 可独立作为 bug 修复。

---

## 5. 建议处理顺序

1. **立即修（独立小改，用户可见）**：补 `.notice--error`（§2.2）。
2. **产品确认后修**：`.assetstage` 光晕常驻还是生成中（§2.1）；是否放宽 reduce 下的关键动效（§1.2）。
3. **随主题重构一起清理**：§2.3 死样式（含 `assetedit__foot` 与对应 QA 选择器）、§2.4 钩子、§2.5 的 `--bg-soft` 和无用 token、不可达断点。
4. **随 P1–P5 实施**：§4 的预览承诺逐项接线。

## 6. 验证记录

- 静态：Node 脚本解析 `styles.css` 的类选择器与 `src` 全部 `.tsx/.ts/.mjs/.html` 交叉核对；`theme.css` 自定义属性定义/引用对账；`@keyframes`、`transition`、`animation`、`@media`、`prefers-reduced-motion` 逐条列出。
- 动态：用 `out/` 构建产物在隔离目录（`STARMIX_DATA_DIR` 与 Electron `userData` 均指向任务目录临时目录，`db/seed.mjs` 演示数据）实际启动主窗口；通过 `executeJavaScript` 进入资产页、选中资产，读取计算样式与几何矩形；通过 DevTools 协议模拟 `prefers-reduced-motion: no-preference` 复测。正式数据目录未读取、未写入。
- 未做：未运行会调用真实模型/网络的 QA 流程；未逐类审计 `vendor/ai-canvas` 内部样式（仅核实入口未接入 Starmix `theme.css`）。
