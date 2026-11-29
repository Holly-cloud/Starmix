# AGENTS.md · 织星 Starmix 改动准则

人和 AI 改这个仓库，都按这份文件走。四条是**默认**，不是禁令：项目还在探索期，结构改动本来就频繁，准则用来兜底，不用来拦住更简单的做法。

唯一例外是准则 4 的第 ④ 问：`npm test` 的结构回归必须通过，新增或删除目录必须已登记。

## 四条准则

**1. 不留看不见的东西。**
判据：它要么能从界面走到，要么在仓库里有合法身份——被 import 链调用、被 test 跑到、被 skills 装载。
三类都算未接线：没人调用的代码、只有测试在用的实现、有开关但没入口的功能。
另外两类同样算：空目录，以及不落在任何合法身份里的文件。
处理方式不变：在收尾报告第 4 行列出，由用户决定删掉还是补线；不默认保留占位目录。

**2. 界面克制，布局先批。**
判据：一屏（页面 / 弹窗 / 浮层）只服务一个决定，三条都满足才算：
① 只有一个主操作；② 每个入口在本屏都有去处，没有"以后再说"；③ 不属于本步的信息不提前露出。
新增页面、面板、入口，或改动既有布局，先说一句方案（入口在哪、这屏替用户决定什么），同意后再写代码。

**3. 模块化：先定环，再定职责。**
四环指产出，不指目录：文=剧本稿，图=资产，镜=分镜，画=成片。
环之外只有三个桶：平台能力（被两个以上域用）、画布傍支（独立窗口，只经 contract 与主流程交换）、支撑（scripts / db / resources，不参与构建）。
两轴，按顺序回答：
- 环：属于哪一环；答不出环，就答"它服务哪一环的哪个产出"。
- 职责：算（解析、计算、提示词拼装）、存（数据库读写）、说（IPC 契约与门面）、画（界面）。一个文件只担一个。

落点由职责决定，不由习惯决定（见"结构落点"）。
域内子目录按需存在，不建空壳：main 与 renderer 是默认，skills / test / contract / index 只有该域真的有时才出现。
拆分门槛：一个目录里出现两种职责才拆；拆完不留空目录。每个目录属于哪个环、管什么，见 `docs/architecture/README.md`；这份文件只定义怎么归类，不维护名单。

**4. 文件树即文档。**
四问全答"是"才算清楚：
① 只看 src 两层，能说出四环各在哪；
② 每个目录名只对应一个概念，没有两个同义名（compose 与 creation-canvas 这类要能用一句话分清）；
③ 每个目录非空，且其中文件都能被 import 链、测试或技能装载追到；
④ 新增或删除的目录已在 `docs/architecture/README.md` 登记，且 `npm test` 的结构回归通过。
第 ④ 问没有例外：结构回归会替你发现漏登记，别等它。
与准则不符但还没处理的，按编号登记在 `docs/architecture/README.md` 的「已知债务」，不假装不存在。
整齐不是目的，可读才是；但"读到的树是准的"不是可选项。

## 结构落点

这张表只定规则，不定名单；域与平台模块的完整清单在 `docs/architecture/README.md`。

| 要放的东西 | 落点 | 约束 |
|---|---|---|
| 某域的业务逻辑（算 / 存） | `src/features/<域>/main/` | 不 import 其他域的实现 |
| 该域的界面 | `src/features/<域>/renderer/` | 只经 preload 走 IPC |
| 提示词与技能 | `src/features/<域>/skills/<技能名>/` | 跨域复用才放根 `skills/` |
| 两侧共用的类型与通道名 | 该域 `contract.ts`；全局面在 `src/platform/contract.ts` 转发 | 不各自手写字符串 |
| 被两个以上域用的非业务能力 | `src/platform/<能力>/` | platform 不 import 任何 features |
| 只服务界面的通用组件 | `src/renderer/src/components/` | 不放业务规则；只服务单一域的放该域 `renderer/` |
| 域内回归 / 跨域回归 / 外部驱动的界面自检 | 该域 `test/` / `scripts/test/` / `scripts/qa/qa-<流程>.mjs` | 新测试要进 package.json |
| 库结构 | `db/migrations/NNNN_<动词>_<对象>.sql` | 只增不改 |
| 给 `db:verify` 直跑的查询 | `db/lib/queries/<领域>.mjs` | 只放 SQL 与说明，不放业务规则 |
| 设计记录 | 按 `docs/README.md` 的分工 | 不新增 docs 子目录 |
| 组合根（IPC 注册、窗口创建、自检调度） | `src/main/` | 唯一允许同时认识所有域的地方 |
| 界面自检流程（进程内） | `src/qa/qa.ts` 的 `run<流程>Qa` | 外部驱动脚本另放 `scripts/qa/qa-<流程>.mjs`，两边不混用 |

默认不做：新增顶层目录；建空目录占位；同一个能力在两个域各存一份；把业务规则放进 platform。

域根只允许 `contract.ts` / `index.ts` / `read.ts`（纯转发）；实现一律进 `main/` 或 `renderer/`。

命名：
- 目录与不含 JSX 的文件用小写连字符，不加 `starmix-` 前缀。
- React 组件文件用 PascalCase；hook 以 `use` 开头（camelCase）；其余文件不跟组件命名走。
- 纯逻辑且要被 node 直接跑来测的，写 `.mjs` 并手写 `.d.mts`；参与构建或含 JSX 的，写 `.ts` / `.tsx`。同一目录不混用两种职责。

## 边界

依赖方向固定为：

```
renderer → preload → platform/contract（仅类型）→ 域门面 features/<域>/index.ts → 域内实现
features/<域>/main → platform/*（允许）
src/main → platform/* 与各域 index.ts（组合根）
```

- `platform/*` 不 import 任何 `features/*`；唯一例外是 `platform/contract.ts` 的类型转发。
- 组合根（IPC 注册、窗口创建、自检调度）只能住在 `src/main/`，不许住进 `platform/`。
- 跨域只经对方 `index.ts`，不直接 import 别人的 `main/`。
- 域间依赖不得成环；出现环先拆环，不要靠门面掩盖。
- 界面组合：`renderer/src` 可以 import 各域 `renderer/`；域 `renderer/` 之间不许互相 import，只能经 props 或 contract 交换。
- 域需要别的域的数据时，开一个 Port（参考资产域的 `AssetCatalogPort`），不要反向调用。
- 新域必须有 `index.ts` 门面才算存在；没有门面的域，改到它时先补门面再动逻辑。

## 准则冲突时

准则和"更简单的实现"打架，不自行取舍，也不为了符合这份文件放弃简化：把冲突和两个方案的代价说出来，由用户拍板。

有意不走某条准则，在收尾报告里写一句理由就够，不需要额外文档，也不需要审批。

## 收尾报告

报之前先过两问：`npm test` 的结构回归是否通过、新目录是否已登记（没碰目录就答"未涉及"）；新增文件是否都能被 import 链、测试或技能装载追到。任一不过，先修再报。

然后四行：做了什么 / 动了哪些路径 / 有意偏离的准则及理由 / 发现的未接线项（含空目录）。

## 细节去哪看

这份文件只写"默认怎么走"，不重复可查的事实。按需去读：

- `docs/architecture/README.md`：每个目录属于哪一环、管什么（放新文件前必读）
- `README.md`：一句话定位、四步流水线、命令
- `docs/README.md`：文档分工与索引
- `db/migrations/`：库结构；`version-approvals.json`：发版审批；`package.json`：命令与测试入口
- 改拆镜、生成、技能的行为前：先读 `docs/decisions/adr.md` 对应小节，再读 `docs/plans/` 里的同题方案

本文件取代根目录原来的 `Must Read - Developer Guidelines.txt`（2026-11-24 并入）。
