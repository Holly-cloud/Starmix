# 文件结构重整方案（设计稿 · 未改代码）

本文只回答一件事：**把现在的目录调整成什么样，能让每条环的代码落在一处、让 src 两层就能读出产品结构。**
不含代码改动；落地顺序、需要同步改的文件见第 7、8 节。

---

## 1. 现状：先量一遍

`src` 下 296 个文件、47593 行（ts / tsx / mjs），分布如下：

| 位置 | 文件数 | 行数 | 今天管什么 |
|---|---:|---:|---|
| `src/features/` | 182 | 24603 | 六个业务域：project / script / split / asset / compose / creation-canvas |
| `src/platform/` | 62 | 11023 | core / config / render / comfy / video / updater / canvas / contract |
| `src/qa/` | 1 | 5717 | 47 个界面自检流程，一个文件 |
| `src/renderer/` | 27 | 4596 | 主窗口壳：App、侧栏、设置/任务/更新页、9 个未接线的 ui 原语 |
| `src/main/` | 2 | 1415 | 进程入口 398 行 + 全部 IPC 注册 1017 行（126 个通道） |
| `src/preload/` | 1 | 239 | 两张扁平 API 表（主窗口 120 个方法 + 画布 20 个） |

### 1.1 用准则 4 的四问打分

| 问 | 结论 | 依据 |
|---|---|---|
| ① 只看 src 两层能说出四环在哪 | **半过** | `src/features` 下是六个名字，四环的对应只在 `docs/architecture/README.md` 里；文拆成 project + script、画拆成 compose + creation-canvas + `platform/canvas` |
| ② 一个目录名只对应一个概念 | **不过** | 「render」三处：`src/renderer`、`platform/render`、各域 `renderer/`；「canvas」三处：`features/compose`（画页）、`features/creation-canvas`（画布窗口）、`platform/canvas`（种子坐标）；`script` 既指原文列又指剧本稿域 |
| ③ 目录非空且文件可追溯 | **过**，但有例外 | 9 个 `components/ui/*.tsx` 与 `lib/utils.ts` 全仓无引用（见第 10 节） |
| ④ 清单与结构回归 | **过** | `test:structure` 10 项通过（改动前基线） |

### 1.2 真正的问题不是"乱"，是"散"

一条环的功能今天落在 **8~10 处**，改一处要在这些地方之间来回找：

| 层 | 今天的落点 | 问题 |
|---|---|---|
| 类型与通道名 | `src/platform/contract.ts`（1803 行，几乎所有环的类型都在这里） | 契约层没有按环归属，只有 asset / creation-canvas / script / split 的少部分类型搬回了域 |
| IPC 处理 | `src/main/ipc.ts`（1017 行、126 个通道、五个环混排） | 组合根与业务适配搅在一起，改一条环要在大文件里挪 |
| IPC 桥 | `src/preload/index.ts`（两张扁平表） | 白名单没有按环分组 |
| 界面自检 | `src/qa/qa.ts`（5717 行、47 个流程） | 支撑层一个文件承载五个环的界面验收 |
| 域内 | `features/<域>/{main,renderer,skills,test}` | 本身没问题，但 split 的 `main/` 一个目录 33 个文件、9190 行，混了规划/生成/校验/存储四种职责 |
| 平台界面 | `src/renderer/src/views`（Settings 1031 行） | 设置/任务/更新是平台能力的界面，却没有归属目录 |
| 打包与类型 | `electron-builder.yml`、`tsconfig.*.json`、`package.json`、`platform/render/skills.ts` | 各处硬编码 `src/features/<域>/…` 路径，结构一动就漏 |

一句话：**业务按环长出来了，但契约、装配、自检、平台界面还按"先来后到"堆着。**

---

## 2. 设计原则

### 2.1 三个轴，按顺序回答

1. **环**：文 / 图 / 镜 / 画，加一个傍支（画布窗口）。这是产品本体的顺序，也是目录第一层。
2. **职责**：算 / 存 / 说 / 画。这是域内第二层，一个文件只担一个。
3. **装配**：进程、窗口、通道注册顺序。只住在 `src/main`。

### 2.2 五区 + 环内统一骨架

`src/features` 一级只放五个目录，各自一套相同位子（按需出现，不建空壳）：

```
<环>/
  contract.ts   说：实体类型 + 通道名 + 对外接口片段
  index.ts      说：门面，域外唯一入口
  main/         算 + 存（含 ipc.ts：本环通道处理）
  renderer/     画
  skills/       提示词与技能（按需）
  test/         域内回归（按需）
  qa/           界面自检流程（按需）
```

环内还要再分时，用**子域**，子域同样一套骨架——判据是"这一环真有第二个可独立交付的产物/阶段"：

- 文有两个：原文与集（`project`）、剧本稿（`screenplay`）
- 图有两个：资产档案与提取（`extract`）、风格与出图（`generate`）
- 镜、画、画布各只有一个阶段 → 环根直接用 `main/` `renderer/`

### 2.3 环是阅读单位，不是依赖单位

合并成五区之后，`文 → 镜`（项目页读拆镜来源新鲜度）与 `镜 → 文`（拆镜复用剧本解析台词）会同时存在。**这是既有事实，不是新引入的环**：依赖仍按子域检查（`writing/project → storyboard`、`storyboard → writing/screenplay`，不成环）。结构回归的成环检查必须留在子域粒度，不能升到环粒度，否则会误报。

### 2.4 平台只有三件事

被两个以上环用、不 import 任何环、不含业务规则。反过来：**只被一个环用的东西不进 platform**——今天 `platform/canvas/seed-layout.mjs` 只被 compose 与它的测试用，应回 `film`。

### 2.5 产品特征 → 结构落点

| 软件的特点 | 结构上怎么体现 |
|---|---|
| 一项目多集，每集走文→图→镜→画 | 五区；项目与集只住在 `writing/project`，是唯一的"容器"概念 |
| 每步产物可标黄重做 | 每区 `contract.ts` 里的 `stale` 字段 + 区内 `main/*/store` 一处读写 |
| 生成都是后台长任务 | 后台账本在 `platform/render/tasks`（跨环），各环只提交与查询自己的 job |
| 画布是独立窗口，只经 contract 交换 | `features/canvas`（傍支）+ `src/main/window.ts` 的窗口创建 + 独立 preload 片段 |
| 提示词等于产品力 | 每环自带 `skills/`；跨环复用的才放根 `skills/` |
| 模型/后端/配置/更新都在主进程 | `platform/{render,comfy,video,config,updater,core}`，界面只经 IPC |
| 数据是本地 SQLite、只增不改 | `db/migrations` 平铺、编号即顺序，**不按环分组** |

---

## 3. 目标结构

```
src/
├─ main/                        组合根：唯一同时认识所有环的地方
│  ├─ index.ts                  进程生命周期：userData、迁移确认、主题、启动窗口
│  ├─ window.ts                 主窗口创建 + 启动期自检调度
│  ├─ media-protocol.ts         starmix-media 协议与 Range 响应
│  └─ ipc.ts                    装配：按顺序调用五个环与平台提供的注册函数
│
├─ preload/
│  ├─ index.ts                  contextBridge 装配（starmix + starmixCanvas）
│  └─ api/
│     ├─ writing.ts  assets.ts  storyboard.ts  film.ts  canvas.ts  system.ts
│
├─ features/                    一级只放四环 + 傍支
│  ├─ writing/                  文：原文 → 剧本稿
│  │  ├─ contract.ts  index.ts
│  │  ├─ project/               main/ renderer/       项目、集、导入与查询
│  │  └─ screenplay/            main/ renderer/       小说 → 剧本稿、章节识别
│  ├─ assets/                   图：资产
│  │  ├─ contract.ts  index.ts
│  │  ├─ extract/               main/ renderer/ skills/
│  │  ├─ generate/              main/ renderer/ skills/ test/
│  │  ├─ renderer/              资产工作区（AssetWorkspace / 生成态 / Lightbox）
│  │  ├─ test/  qa/
│  ├─ storyboard/               镜：分镜（原 split）
│  │  ├─ contract.ts  index.ts  read.ts
│  │  ├─ main/
│  │  │  ├─ source/             取稿与来源事实：split-source、novel-stats、prior-context(-read)
│  │  │  ├─ plan/               引擎与规划：engines、engine-prompts、modes、story-grouping、split-provenance、split-plan、preparation
│  │  │  ├─ generate/           逐段生成：generate、split-job、split-grounding、split（共用镜头约束）
│  │  │  ├─ check/              校验：validate、split-check
│  │  │  ├─ store/              段落/镜头/套/绑定的读写：shots、apply、split-snapshots、shot-assets
│  │  │  └─ ipc.ts              本环通道处理
│  │  ├─ renderer/
│  │  │  ├─ board/              分镜板（ShotsView）
│  │  │  ├─ dialog/             拆镜对话框、事实编辑、前文承接、运行面板
│  │  │  └─ assets/             资产绑定对话框
│  │  ├─ skills/  test/  qa/
│  ├─ film/                     画：成片（原 compose）
│  │  ├─ contract.ts  index.ts
│  │  ├─ main/
│  │  │  ├─ prompt/             video.mjs、video-references.mjs（纯文本，可离线测）
│  │  │  ├─ generate/           调视频后端、任务与取消、落盘
│  │  │  ├─ store/              成片查询、选中/删除、工作流快照、参考图选择
│  │  │  ├─ seed/               铺进画布的种子（含原 platform/canvas 的 seed-layout）
│  │  │  └─ ipc.ts
│  │  ├─ renderer/              CanvasView 与拆件
│  │  ├─ test/  qa/
│  └─ canvas/                   画·傍支：AI Canvas 独立窗口（原 creation-canvas）
│     ├─ contract.ts  index.ts
│     ├─ main/                  窗口、生成桥、任务账本、媒体落库
│     ├─ renderer/{host,canvas,ui}/
│     ├─ skills/  qa/
│
├─ platform/                    跨域能力，不 import 任何环
│  ├─ core/                     数据根、DB、迁移、原子写、备份、重置、媒体路径、主题
│  ├─ config/                   配置与密钥
│  ├─ render/                   LLM、任务队列、技能装载
│  ├─ comfy/  video/  updater/
│  └─ contract.ts               全局面：AppInfo / Task / Update / Config / Backup + 各环契约转发
│
├─ renderer/src/                主窗口壳：只做路由与组合
│  ├─ App.tsx  main.tsx  styles.css  theme.css
│  ├─ components/               Rail / HomeBar / ThemeMenu / LlmStreamMonitor
│  ├─ components/ui/            通用界面原语（含 ConfirmDialog，供壳与各环 renderer 共用）
│  ├─ panes/                    settings/ tasks/ update/ local-model/（平台能力的界面）
│  └─ lib/
│
└─ qa/                          自检调度（支撑）
   ├─ index.ts                  流程表：flow 名 → 函数
   ├─ dom.ts                    waitFor / click / 截图等公共原语
   └─ flows/{shell,platform}.ts 壳与平台自检（主题、侧栏动效、设置、更新、任务、重置、Comfy）
```

仓库其余部分不动：`db/`（33 个只增不改的迁移 + lib + migrate/seed/verify）、`scripts/{test,qa,tools,support,fixtures}`、`resources/`、`skills/`、`vendor/`、`design/`、`build/`、`agent-rules/`、`docs/`。

---

## 4. 每个区块的职责与边界

| 区块 | 环 | 管什么 | 不许做什么 |
|---|---|---|---|
| `src/main/` | 支撑 | 进程生命周期、窗口、协议、**通道注册顺序** | 不放业务规则；不认某个环的内部实现 |
| `src/main/ipc.ts` | 支撑 | 只做装配：`registerWritingIpc()` … `registerSystemIpc()` | 不写校验、不拼 SQL |
| `<环>/main/ipc.ts` | 说 | 本环通道的入参校验与处理，调本环门面 | 不 import 别的环内部；不建窗口 |
| `<环>/contract.ts` | 说 | 本环实体类型、通道名、对外接口片段 | 不放实现；不 import 别的环实现 |
| `<环>/index.ts` | 说 | 域外唯一入口（门面） | 不承载逻辑 |
| `<环>/main/` | 算 / 存 | 解析、计算、提示词拼装、数据库读写 | 不 import 别的环 `main/`；不碰 Electron 窗口 |
| `<环>/renderer/` | 画 | 本环界面 | 不直接读库、不 import 别的环 `renderer/` |
| `<环>/skills/` | 算 | 提示词、系统指令、输出契约、检查器 | 跨环复用的才放根 `skills/` |
| `<环>/test/` | 支撑 | 本环单模块与流程回归（`.mjs` + `.d.mts`） | 不放跨环回归（去 `scripts/test/`） |
| `<环>/qa/` | 支撑 | 本环界面自检流程 | 不放公共原语（去 `src/qa/dom.ts`） |
| `src/platform/<能力>/` | 平台 | 被 ≥2 个环用的非业务能力 | 不 import 任何 `features/*`；不含业务规则 |
| `src/platform/contract.ts` | 平台 | 全局面 + 各环契约的类型转发 | 不写实现，不重复定义环内实体 |
| `src/preload/api/<环>.ts` | 说 | 本环白名单方法，逐条 `invoke` | 不暴露 `ipcRenderer` 本身 |
| `src/renderer/src/` | 支撑 | 主窗口壳：路由、侧栏、顶栏、跨环跳转 | 不放环内业务规则（放各环 `renderer/`） |
| `src/renderer/src/panes/` | 支撑 | 平台能力的界面（设置/任务/更新/本地模型） | 不放环内业务 |
| `src/renderer/src/components/ui/` | 支撑 | 通用界面原语，壳与各环 renderer 都可用 | 不放业务规则与数据访问 |
| `src/qa/` | 支撑 | 流程表 + 公共原语 + 壳/平台自检 | 不放单个环的界面验收 |

依赖方向（在现有基础上只补两条）：

```
renderer → preload → platform/contract（仅类型）→ 环门面 → 环内实现
环 main → platform/*（允许）
src/main → platform/* 与各环门面（组合根）
环 renderer → src/renderer/src/components/ui（通用原语，允许）
环 main/ipc.ts → 本环门面 + platform（不允许直接认识别的环门面）
```

---

## 5. 旧 → 新 对照

| 今天 | 目标 | 动作 |
|---|---|---|
| `features/project/` | `features/writing/project/` | 移动 |
| `features/script/` | `features/writing/screenplay/` | 移动 + 改名（与 `ScreenplayView` / `screenplay.ts` 对齐） |
| `features/` 新增 | `features/writing/contract.ts`、`index.ts` | 新增（项目/集的类型从 platform/contract 迁入） |
| `features/asset/` | `features/assets/` | 改名；内部 `extract/` `generate/` `renderer/` `test/` 不动 |
| `features/split/` | `features/storyboard/` | 改名；`main/` 拆五层、`renderer/` 拆三组 |
| `features/compose/` | `features/film/` | 改名；`main/` 按 算/存 拆四组 |
| `features/creation-canvas/` | `features/canvas/` | 改名（内部 `host/` `canvas/` `ui/` 不动） |
| `platform/canvas/` | `features/film/main/seed/` | 下沉（只被 film 用）；连带 `scripts/test/test-seed-layout.mjs` → `film/test/` |
| `platform/render/` | `platform/render/` | 暂留；可选拆 `llm/` `jobs/` `skills/`（第 9 节） |
| `src/main/ipc.ts` | `src/main/ipc.ts`（≈40 行装配）+ 各环 `main/ipc.ts` | 拆分 |
| `src/main/index.ts` | `src/main/{index,window,media-protocol}.ts` | 拆分 |
| `src/preload/index.ts` | `src/preload/index.ts` + `api/<环>.ts` | 拆分 |
| `src/qa/qa.ts` | 各环 `qa/` + `src/qa/{index,dom}.ts` + `flows/` | 拆分 |
| `platform/contract.ts` 里的环内类型 | 各环 `contract.ts` | 迁移（platform/contract 只转发） |
| `src/renderer/src/views/` | `src/renderer/src/panes/{settings,tasks,update,local-model}/` | 移动；`ProviderEditDialog`、`ProviderPresetDialog` 归到 settings |
| `src/renderer/src/components/ConfirmDialog.tsx` | `components/ui/confirm-dialog.tsx` | 移动（两个环的 renderer 都在用） |
| `scripts/test/{test-novel,test-checks,test-modes,test-skill-extensions,test-video,test-seed-layout}.mjs` | 对应环 `test/` | 归位（现在测的是单个环，按落点表应归环） |
| `db/`、`scripts/qa/`、`resources/`、根 `skills/` | 不变 | — |

改名波及面：`git grep features/` 命中 **22 个文件**（域内跨域引用 5 个，域外 17 个），加 5 个配置文件。不是大工程，值得一次做干净。

---

## 6. 三处关键的「聚合」

### 6.1 说层归环（类型 / 通道 / 处理 / 白名单 四件同源）

今天一条环的接口分散在四个文件：`platform/contract.ts`（类型）→ `platform/contract.ts`（通道名）→ `src/main/ipc.ts`（处理）→ `src/preload/index.ts`（白名单）。目标是四件落在同一环：

```
<环>/contract.ts      类型 + IPC 切片 + 对外接口片段
<环>/main/ipc.ts      处理与入参校验
src/preload/api/<环>.ts  白名单（与 ipc.ts 一一对应）
src/main/ipc.ts       只调用 register<环>Ipc()
```

收益：改一个功能时"类型—处理—白名单"在同一目录；某条环的通道清单可以一眼看完；`platform/contract.ts` 从 1803 行降到全局面 + 转发（约 300 行）。

### 6.2 自检归环

`src/qa/qa.ts` 5717 行、47 个流程，是最大的单文件。拆法：环内界面验收跟着环走（import / script / extract / asset-gen / split / shots / canvas / video / ai-canvas），壳与平台验收留在 `src/qa/flows/`，公共原语收进 `src/qa/dom.ts`，`src/main/window.ts` 用一张流程表取代今天 40 个 `else if`（`STARMIX_QA` 取值不变，`scripts/qa/*.mjs` 外部脚本不受影响）。

### 6.3 平台界面有归属

`SettingsView`（1031 行）/ `TasksView` / `UpdatePane` / `LocalModelPane` 属于平台能力的界面，今天挂在 `renderer/src/views` 这个无主目录里。改为 `panes/`：壳负责路由，每个 pane 对应一项平台能力（配置中心 / 任务 / 更新 / 本地模型），并把只服务配置中心的两个弹窗收进去。

---

## 7. 落地时需要同步调整（逐文件）

| 文件 | 要改什么 |
|---|---|
| `docs/architecture/README.md` | **整块重写** `structure` 区块：环→五区对照、每个环的骨架、新增 `features/*/qa/`、`main/ipc.ts`、`preload/api/`、`renderer/src/panes/`、`src/qa/flows/`；删掉 `platform/canvas`；已知债务追加「环已合并、依赖仍按子域检查」 |
| `AGENTS.md` | ① 结构落点表加「IPC 处理 → 各环 `main/ipc.ts`，`src/main` 只决定注册顺序」；② 域内骨架补 `qa/`；③ 「组合根」措辞改为"装配顺序与窗口创建"，避免与域内 `main/ipc.ts` 打架；④ 明确"环是阅读单位，依赖按子域检查"；⑤ 删掉对 `src/qa/qa.ts` 具体文件名的硬引用 |
| `scripts/test/test-structure.mjs` | ① `CONTAINERS` 与 `RINGS` 改为五区白名单；② 「features 下的模块都登记了」遍历深度改为"环 + 环内子域"；③ 「每个域都有 index.ts 门面」对环与子域分别检查；④ 成环检查改到子域粒度；⑤ 「域的 renderer 之间不互相 import」按环检查；⑥ 技能目录发现支持两层；⑦ **新增**：环根必须有 `contract.ts` + `index.ts`；⑧ **新增**：`electron-builder.yml` 的 `extraResources.from`、`components.json` 的 css、`platform` 里硬编码的 skills 根路径必须真实存在（今天这三处都有失效项） |
| `tsconfig.node.json` | `src/features/*/main/**` → `src/features/**/main/**`；补 `src/features/**/qa/**`（若靠 import 传递可省，但显式更稳） |
| `tsconfig.web.json` | renderer glob 同样加 `**`；`exclude` 的 `src/features/creation-canvas/renderer/**` → `src/features/canvas/renderer/**` |
| `package.json` | `test:split`、`test:brief`、`test:asset-image`、`test:canvas`、`test:video` 等脚本里的路径；新迁入域 `test/` 的入口；`test:structure` 保持在 `npm test` 末尾 |
| `electron-builder.yml` | `extraResources` 四处 `from: src/features/.../skills` 的路径 |
| `src/platform/render/skills.ts` | `skillsRoots()` 里四条 features 路径；建议改为由组合根注入（见第 9 节） |
| `components.json` | `tailwind.css` 指向不存在的文件：要么指向 `features/canvas/renderer` 的真实样式，要么删掉整份配置（见第 10 节） |
| `src/main/index.ts` | QA 分支链迁到 `src/qa/index.ts` 流程表；协议与窗口拆出 |
| `docs/README.md` | 索引加本文一行 |
| `docs/architecture/target-architecture.svg` | 按五区重画（可与本文同期） |
| `.githooks/pre-commit`、`scripts/qa/*.mjs`、`db/*` | 不动 |

---

## 8. 分期与验收

每期都是"能单独说明、能单独回退"的一次提交；实现 + 测试 + 登记同一笔。

### 一期：归位，不改名（行为零变化）

拆 `src/main/ipc.ts`、`src/main/index.ts`、`src/preload`、`src/qa/qa.ts`；`platform/contract.ts` 的环内类型迁回各域；`views/` → `panes/`。
**验收**：`npm run typecheck`、`npm test` 全绿；`npm run dev` 各页可进（需桌面环境）；自检流程名与 `scripts/qa/*.mjs` 保持兼容。

### 二期：环收口，改名

`features` 收为五区；`platform/canvas` 下沉到 `film`；同步 22 个 import 与 5 个配置文件；重写 `docs/architecture/README.md` 清单与 `test:structure`。
**验收**：结构回归全绿（含新增的"引用路径必须存在"检查）；`typecheck` 两端通过；`npm run dist` 能打出包（skills 与画布产物路径正确）。

### 三期：域内分层

`storyboard/main` 五层、`film/main` 四组；`video-gen.ts`（1302）、`AssetWorkspace.tsx`（1715）、`CanvasView.tsx`（1327）、`SplitDialog.tsx`（1318）按截面拆件；`scripts/test` 里单环测试归位到环 `test/`。
**验收**：每环 `test/` 入口进 `package.json`；`npm test` 全绿；三条环的页面手验一遍。

---

## 9. 不做 / 可延后

- **不做**：按技术类型分层（不建 `controllers/` `models/` `services/`）；合并 `db/migrations`（只增不改，编号即顺序）；把 `qa` 抽成独立包；为了"看起来对称"给单阶段环硬塞子域。
- **可延后**：`platform/render` 拆成 `llm/`（llm、llm-streams、providers、grsai）+ `jobs/`（tasks）+ `skills/`（skills 与技能检查/扩展/分节）。收益是消掉第三个 "render"、让技能装载独立成块；代价是 28 个文件引用要改，建议放到三期之后单独一笔。同时把 `skillsRoots()` 的硬编码改为组合根注入（各环 `index.ts` 导出自己的技能根目录），这样 platform 不再认识 `src/features/...` 路径。
- **可延后**：`platform/core`（19 个文件）按 存（db/迁移/原子写/备份/重置）与 环境（路径/主题/事件）再拆两dir；引用面 43 个文件，收益低于风险。

---

## 10. 设计时发现的未接线项（按准则 1 登记，待用户定夺）

1. `src/renderer/src/components/ui/` 下 9 个文件（badge / button / card / input / popover / progress / select / slider / textarea）与 `src/renderer/src/lib/utils.ts` **全仓无任何引用**（也没有 `@/components/ui` 形式的使用）。`clsx` / `tailwind-merge` / `class-variance-authority` 三个依赖只被它们使用（`radix-ui`、`lucide-react` 另有 `AssetWorkspace` 在用）。要么接线成通用原语（本期方案给了位子：`components/ui/`，并让 `ConfirmDialog` 也搬进去），要么连同 `components.json` 一起删掉。
2. `components.json` 的 `tailwind.css` 指向 `src/features/creation-canvas/renderer/styles/canvas-window.css`，**该文件不存在**。
3. `scripts/test/test-theme.mjs` 的颜色白名单里列了不存在的 `src/features/creation-canvas/renderer/theme-colors.ts`——不报错，但清单已失真。
4. `platform/canvas/` 只有一个文件、只被一个环使用，按"被两个以上环用"的平台资格不成立。
5. 域根 `read.ts` 只有 `split` 有（规则里它是可选项），本文把它当作 `storyboard` 的既有特例保留，不向其他环推广。

---

## 11. 与外部做法的关系

仓库内即可查清的问题（目录归属、依赖方向），按 AGENTS「先看外部成熟做法」的免搜条款不另检索。这套分区与业界 "vertical slice / feature-sliced" 的结论一致：按业务产物切竖片、每片自带契约与界面、跨片能力下沉到平台层——本仓库的"四环"本来就是同一思路，本文只是把已经长出来的竖片补齐了接口、自检与装配三处。
