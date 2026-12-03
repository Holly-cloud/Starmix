# 浅色 / 深色双主题方案

状态：已实现（2026-12-03）

## 1. 目标

- 同时提供浅色与深色两种主题，两套色调都满足可读性（正文与关键操作按 WCAG AA 对比度校验）。
- 两个窗口（主窗口、创作画布）共用同一主题，切换后同时生效，重启后保留。
- 新增界面只引用 token 就能自动获得两套主题，不靠逐屏补样式；用测试拦住硬编码色值回潮。

## 2. 已定决策

| 项 | 决定 |
|---|---|
| 选项 | 三档：跟随系统 / 浅色 / 深色 |
| 默认值 | 跟随系统（首次安装与老配置升级后都按此处理） |
| 切换入口 | 只在主窗口顶栏：一个图标按钮 + 三选一菜单 |
| 浅色基调 | 暖纸中性：近白带少量暖紫灰，保留品牌暖棕强调色 |

## 3. 现状盘点

- [styles.css](file:///c:/Users/Holly/Documents/Starmix/src/renderer/src/styles.css) 共 7466 行，token 集中在文件顶部 `:root`；`color-scheme: dark` 写死。
- 深色写死的视觉值不多：约 23 处 `rgba(8, 6, 10, …)` 阴影、2 处白色高光、1 处 `#08060a` 媒体遮罩；其余 70 余处都走 `var(--accent)` 等 token。
- [canvas-window.css](file:///c:/Users/Holly/Documents/Starmix/src/features/creation-canvas/renderer/styles/canvas-window.css) 复制了一份 shadcn token，另外写死 4 个节点类型色与深色媒体遮罩。
- 两个窗口的背景色在 [main/index.ts](file:///c:/Users/Holly/Documents/Starmix/src/main/index.ts#L26-L48) 与 [creation-canvas/main/window.ts](file:///c:/Users/Holly/Documents/Starmix/src/features/creation-canvas/main/window.ts#L44-L60) 里分别写死 `#141216`。
- 画布的 JS 颜色（MiniMap、点阵、连线、遮罩）写死在 [CreationFlow.tsx](file:///c:/Users/Holly/Documents/Starmix/src/features/creation-canvas/renderer/board/CreationFlow.tsx#L27-L32)，不受 CSS 主题影响。
- 规范 [ui-design-spec.md](file:///c:/Users/Holly/Documents/Starmix/agent-rules/ui-design-spec.md#L17) 目前明确写着「深色是唯一主题」，需要重写。
- 配置已有 `config.json` 与 IPC 链路（`platform/config`、`contract.ts`、`preload`），适合直接存主题偏好。

## 4. 方案

### 4.1 单一 token 源

新增 `src/renderer/src/theme.css`，两个入口在布局样式之前 import：

- `main.tsx`：`theme.css` → `styles.css`
- `creation.tsx`：`theme.css` → `canvas-window.css`

文件结构：

```css
:root {
  /* 共享：动效、字体、别名、语义浅底 */
  /* 浅色 token（默认） */
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root {
    /* 深色 token，覆盖同名 token */
    color-scheme: dark;
  }
}
```

要求：两块的**主题色 token 名称集合完全一致**（含阴影、图表色、画布类型色、媒体遮罩），由测试强制。这样以后新增一个 token 时，忘了写另一套会直接测试失败。

从 `styles.css` 与 `canvas-window.css` 删除各自的 `:root` 色值块，只留布局与组件规则。`canvas-window.css` 的 `@theme inline` 保持不变，它只是把 shadcn 变量映射成 Tailwind 颜色名。

### 4.2 切换机制：让 `prefers-color-scheme` 决定首帧

不引入 `data-theme` 属性、不放内联脚本、不做启动后重绘：

1. 配置新增 `appearance.theme: 'system' | 'light' | 'dark'`，默认 `'system'`，`normalize()` 容错（非法值回落到默认）。
2. 主进程在创建任何窗口**之前**设置 `nativeTheme.themeSource = theme`。Chromium 会据此解析两个渲染进程的 `prefers-color-scheme`，CSS 首帧即为正确主题，无闪白/闪黑。
3. 窗口背景色按 `nativeTheme.shouldUseDarkColors` 取值（深色 `#141216`，浅色 `#f7f4f8`），替换两处写死的 `backgroundColor`。
4. 新增 IPC `config:save-appearance`：保存配置 → 重设 `nativeTheme.themeSource` → 更新所有窗口背景色 → 返回 `ConfigView`。CSS 由媒体查询自动切换，无需向渲染进程广播主题事件。
5. `nativeTheme.on('updated')`：系统主题在运行中变化时，同步更新窗口背景色；画布 JS 颜色由 `matchMedia` 监听重算。
6. 自检截图可用 `STARMIX_THEME=light|dark` 覆盖（仅 `STARMIX_QA` / `STARMIX_SHOT` 存在时生效），生产路径不受影响。

顶栏入口：`topbar__right` 最左侧放一个图标按钮（跟随系统=显示器图标，浅色=太阳，深色=月亮），点击展开三项菜单；菜单复用现有浮层层级（z 50）、`--bg-elevated` 底、`--shadow-3`、Esc/点外部关闭。主窗口与画布窗口都跟随，画布不另设入口。

### 4.3 色板（暖纸中性）

**表面与文字**

| Token | 浅色 | 深色（现状） |
|---|---|---|
| `--bg-sunken` | `#ece7ee` | `#100e12` |
| `--bg-base` | `#f7f4f8` | `#141216` |
| `--bg-raised` | `#fdfcfe` | `#1b181d` |
| `--bg-overlay` | `#ffffff` | `#221e25` |
| `--bg-elevated` | `#ffffff` | `#2a252d` |
| `--scrim` | `rgba(35, 28, 40, 0.42)` | `rgba(8, 6, 10, 0.66)` |
| `--ink` | `#1d1a21` | `#ece7ee` |
| `--ink-2` | `#514b57` | `#b8b0bd` |
| `--ink-3` | `#6d6675` | `#8b8391` |
| `--ink-disabled` | `#a9a2b1` | `#5d5763` |
| `--line` | `rgba(30, 22, 36, 0.10)` | `rgba(255, 255, 255, 0.08)` |
| `--line-strong` | `rgba(30, 22, 36, 0.20)` | `rgba(255, 255, 255, 0.16)` |
| `--sheen`（新增） | `rgba(255, 255, 255, 0.55)` | `rgba(255, 255, 255, 0.06)` |

浅色下层级仍遵循「越高越亮」：sunken → base → raised → overlay/elevated；最高两层同为白色，靠描边与阴影分层。

**强调与语义**

| Token | 浅色 | 深色（现状） |
|---|---|---|
| `--accent` | `#8a5a2b` | `#c69a6a` |
| `--accent-strong` | `#6f4619` | `#dcb083` |
| `--on-accent` | `#fffaf4` | `#1a1209` |
| `--ok` | `#2f7a58` | `#7fb79b` |
| `--warn` | `#8f6108` | `#d9a441` |
| `--danger` | `#b23a45` | `#d4777f` |
| `--glow-warm` | `rgba(154, 106, 58, 0.30)` | `rgba(198, 154, 106, 0.55)` |
| `--glow-violet` | `rgba(122, 79, 160, 0.20)` | `rgba(167, 124, 196, 0.40)` |
| `--glow-blue` | `rgba(63, 111, 150, 0.18)` | `rgba(110, 160, 200, 0.35)` |
| `--chart-1…5` | `#2f7a58` `#8a5a2b` `#8f6108` `#b23a45` `#7a4fa0` | 现状 |
| `--kind-image/video/asset_image/local_image` | `#2f7a58` `#7a4fa0` `#8a5a2b` `#3f6f96` | 现状 |

浅色里 `--accent` 同时用于描边、焦点环与强调文字，必须够深（`#8a5a2b` 对 `#f7f4f8` 约 5.3:1）；主按钮用 accent 底 + 近白字，约 5.7:1。类型色只用于描边、图标与端口，浅色版取同色系深色。

**阴影（新增 token，替换 23 处写死阴影）**

| Token | 浅色 | 深色 |
|---|---|---|
| `--shadow-1` | `0 1px 3px rgba(35,28,40,0.08)` | `0 1px 3px rgba(8,6,10,0.30)` |
| `--shadow-2` | `0 4px 12px rgba(35,28,40,0.10)` | `0 5px 16px rgba(8,6,10,0.32)` |
| `--shadow-3` | `0 10px 28px -14px rgba(35,28,40,0.16)` | `0 10px 30px -14px rgba(8,6,10,0.50)` |
| `--shadow-4` | `0 18px 45px -26px rgba(35,28,40,0.22)` | `0 18px 45px -26px rgba(8,6,10,0.55)` |
| `--shadow-pop` | `0 30px 60px -30px rgba(35,28,40,0.26)` | `0 30px 70px -30px rgba(8,6,10,0.50)` |
| `--shadow-rail` | `10px 0 28px rgba(35,28,40,0.06)` | `12px 0 36px rgba(8,6,10,0.34)` |
| `--glass-shadow` | `0 18px 40px -24px rgba(35,28,40,0.20)` | `0 18px 45px rgba(8,6,10,0.45)` |

**双主题不变的媒体遮罩**：大图 / 播放器背后的深遮罩在两种主题下都保持深色（内容优先）。新增 `--media-scrim: rgba(8, 6, 10, 0.86)` 与 `--media-scrim-strong: rgba(8, 6, 10, 0.90)`，两块都定义同值，避免测试与语义上被当成「主题色」。

### 4.4 改动清单

| 文件 | 改动 |
|---|---|
| `src/renderer/src/theme.css` | 新增：共享 token + 浅色 `:root` + 深色媒体查询块 |
| `src/renderer/src/styles.css` | 删除 `:root` 色值块；23 处阴影、2 处高光、`color-scheme` 改为 token；补顶栏主题按钮与菜单样式 |
| `src/features/creation-canvas/renderer/styles/canvas-window.css` | 删除重复 token 块；类型色、预览遮罩改引用 token |
| `src/renderer/src/main.tsx` / `creation.tsx` | 先 import `theme.css` |
| `src/platform/contract.ts` | 新增 `ThemeMode`；`ConfigView.appearance`；IPC 通道；`StarmixApi.saveAppearance` |
| `src/platform/config/config.ts` | `AppConfig.appearance`、默认值、`normalize` 容错、`saveAppearance()` |
| `src/main/ipc.ts` | 注册 `config:save-appearance` |
| `src/main/index.ts` | 启动前应用主题；背景色按主题；`nativeTheme` 变化监听；`STARMIX_THEME` 自检覆盖 |
| `src/features/creation-canvas/main/window.ts` | 背景色按主题 |
| `src/preload/index.ts` | 暴露 `saveAppearance` |
| `src/renderer/src/App.tsx` + 新组件 | 顶栏图标按钮与三选一菜单；读取当前模式 |
| `src/features/creation-canvas/renderer/board/CreationFlow.tsx` + 新 `theme.ts` | MiniMap / 点阵 / 连线 / 遮罩按解析后的主题取色 |
| `src/renderer/src/components/ui/slider.tsx` | 滑块 `bg-white` 改为 `bg-background` |
| `scripts/test/test-theme.mjs` | 新增：token 集合校验 + 硬编码色扫描 |
| `scripts/qa/qa-theme.mjs` + `src/qa/qa.ts` | 新增主题自检：切换、持久化、双主题截图 |
| `package.json` | 新增 `test:theme`（进 `npm test`）与 `test:theme-ui` |
| `agent-rules/ui-design-spec.md` | §1 重写为双主题；§5/§9/§11/§12 同步 |
| `docs/README.md` | 索引登记本方案 |

不新增目录，不改数据库，不动版本号。

### 4.5 防止未来界面漂移

`scripts/test/test-theme.mjs` 做三件事，进 `npm test`：

1. 解析 `theme.css`，断言浅色块与深色块的主题色 token 名称集合完全一致，且核心 token 一个不少。
2. 扫描 `src/**/*.css`（`theme.css` 除外）中的十六进制 / `rgba()` / `hsl()` 字面量；`mask-image`、`mask` 里的 `#000` 与媒体遮罩白名单除外。发现即失败并打印文件与行号。
3. 扫描 `src/**/*.{ts,tsx}` 中的 6 位十六进制色值；画布调色板模块与媒体浮层文件白名单除外。

规范同步落地：新增界面只引用 token；颜色 token 必须同时写在两块里；新 token 必须能通过 `test:theme`。这样「适配未来新增界面」不靠记性，靠测试。

## 5. 执行阶段

0. **先验机制（一次探针）**：成败取决于仓库外的 Electron 运行时行为——`nativeTheme.themeSource` 是否真的驱动两个渲染进程的 `prefers-color-scheme`。先用现有 Electron 启动方式做一次最小验证（主进程切 light/dark，渲染进程读 `matchMedia` 并打印结果），拿到结论再写代码；探针跑完即弃，不入库。
1. **token 收口（不改观感）**：建 `theme.css`，迁移 token，替换写死阴影/高光/遮罩；只保留深色块为唯一生效主题，先跑通 typecheck、build、全量测试，并与改造前深色截图比对。
2. **浅色落地**：补浅色 token 块，逐个界面截图检查对比度与层级，调整阴影与光晕强度。
3. **切换链路**：配置字段、contract/IPC/preload、启动应用主题、窗口背景色、顶栏入口。
4. **画布与组件适配**：画布 JS 调色板、滑块、媒体浮层。
5. **规范与回归**：重写规范 §1，补 `test:theme` 与主题自检，跑完整验证。

## 6. 验证口径

- `npm run typecheck`、`npm run build`、`npm test`（含新增 `test:theme`）。
- `npm run test:theme-ui`：临时配置目录下依次切浅色 / 深色 / 跟随系统，断言 `prefers-color-scheme` 与 `config.json` 落盘，输出两套截图。
- 截图覆盖：首页、图（资产）、镜（分镜）、设置、创作画布；浅色与深色各一组。
- 深色基线：改造前后用同一视图截图比对，除顶栏新增按钮外不应有可见差异。
- 手工项：运行中改系统主题（跟随系统模式）两个窗口同时跟随；重启后保留；下拉选项、滚动条等原生控件随 `color-scheme` 变化。

## 7. 风险与取舍

- **默认跟随系统**会让部分老用户在浅色系统上首次看到浅色界面，这是已确认的取舍；顶栏入口随时可切回深色。
- 浅色强调色比品牌原色更深（`#8a5a2b`），主按钮文字改为近白；视觉气质保留，但不是深色版原样搬到浅底。
- 媒体大图 / 播放器遮罩在两种主题下都保持深色，是刻意例外，已作为不变的媒体 token 管理。
- 阴影从逐处手调归并为 6 档，个别组件的阴影会略有统一化；通过截图比对确认不损失层级。
- 机制依赖 Electron `nativeTheme.themeSource` 驱动 `prefers-color-scheme`，两个窗口天然一致；代价是主题是应用级而非窗口级，这正符合需求。

## 8. 本轮不做

- 自定义强调色、对比度增强模式、主题跟随单窗口。
- 设置页重复放主题入口（按已定决策只放顶栏）。
- 为浅色另做一套插图 / 图标 / 品牌素材。
- 修改现有界面结构与文案（除顶栏新增入口外）。

## 9. 执行记录（2026-12-03）

- 机制探针：确认 `nativeTheme.themeSource` 能同时改变两个窗口的 `prefers-color-scheme`，再开始落代码。
- 已落地：`theme.css` 单一 token 源、浅色色板、顶栏三档入口、配置 / IPC / preload、主进程 `nativeTheme` 与窗口底色、画布 JS 调色板、`test:theme` 与 `test:theme-ui`。
- 与规划差异：入口放在顶栏最右侧（刷新之后），不是最左侧；shadcn 变量改为由主题 token 派生，避免重复色值。
- 验证：`npm run typecheck`、`npm run build`、`npm test`、`npm run test:theme-ui` 全部通过；首页 / 设置 / 创作画布已各留深浅两套截图。
