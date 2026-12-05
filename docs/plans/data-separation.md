# 数据分离结构

状态：已实施（2026-12-05）。

## 目标

软件的改造、构建、更新、卸载都不能损坏个人数据。安全不靠「记得备份」，靠结构约束：

- 程序目录与个人数据物理分离；
- 开发环境与正式环境物理分离；
- 更新器、安装器、卸载器不碰个人数据；
- 迁移只增不删，破坏性操作必须由用户显式发起；
- 所有路径由一个入口解析，不再出现「库在一处、素材在另一处」。

按用户决定：**不新增自动备份**。已有的手动导出 / 导入保留，只把路径对齐到新结构。

## 结论

| 项 | 位置 |
|---|---|
| 正式数据根 | `%APPDATA%\starmix\data` |
| 开发数据根 | `%APPDATA%\starmix-dev\data` |
| 自检 / 发布验证 | `STARMIX_DATA_DIR` 指向临时目录 |
| 程序目录 | 安装目录（打包）/ 仓库（开发），只读，不写业务数据 |
| Electron 运行时 | `%APPDATA%\starmix`（正式）/ `%APPDATA%\starmix-dev`（开发） |

数据根内部与现有备份归档保持同构，减少映射：

```text
%APPDATA%\starmix\
├─ Cache\  Code Cache\  GPUCache\  Local Storage\  ...   ← Electron 运行时，可丢弃
└─ data\                                                  ← 个人数据根，升级只读不删
   ├─ db\
   │  └─ starmix.db
   ├─ media\
   │  ├─ assets\
   │  ├─ ai-canvas\
   │  └─ outputs\
   ├─ config\
   │  ├─ config.json
   │  └─ secrets.json
   ├─ skills\                                            ← 用户改过的技能覆盖
   ├─ comfy-workflows\                                   ← 历史工作流，保留可导入
   └─ prompts\                                           ← 历史提示词覆盖，保留
```

开发环境把整个 Electron userData 指到 `%APPDATA%\starmix-dev`，数据根随之独立：

```text
%APPDATA%\starmix-dev\
├─ （Electron 运行时）
└─ data\
   └─ （与正式版相同的目录结构）
```

## 现状与问题

| 数据 | 正式版当前位置 | 开发版当前位置 | 问题 |
|---|---|---|---|
| 数据库 | `%APPDATA%\starmix\starmix.db` | 仓库 `data/starmix.db` | 开发数据在程序树内，清理仓库或重克隆会丢 |
| 素材 | `%APPDATA%\starmix\media` | 仓库 `data/media` | 同上 |
| 配置 / 密钥 | `%APPDATA%\starmix\config.json`、`secrets.json` | 同一份正式目录 | `npm run dev` 会直接改写正式配置 |
| 技能覆盖 | `%APPDATA%\starmix\skills` | 同一份正式目录 | 开发调试会污染正式技能 |
| 工作流 / 提示词 | `%APPDATA%\starmix\comfy-workflows`、`prompts` | 同一份正式目录 | 与新数据根分散 |
| 自检隔离 | — | `STARMIX_DB`、`STARMIX_MEDIA_DIR`、`STARMIX_CONFIG_DIR` 三个独立变量 | 只设一个就会拆散数据 |

升级相关的实际风险：

1. `db/migrations/0032_storyboard_format_v2.sql` 在启动迁移时清空分镜、段落、输出记录，并删除 `media/outputs`；迁移前没有保护。
2. `config.json` 没有「配置版本高于应用」的保护。旧版应用读到新版配置后保存，会静默丢掉不认识的字段。
3. `restoreBackup` 先删本机 `media/` 再复制暂存内容，复制中途失败会同时失去新旧素材。
4. 安装器「清空所有数据」和卸载器直接删 `%APPDATA%\starmix`，路径写死；数据根调整后要同步。

## 数据分层

按「丢失后的代价」分四层，迁移与清理规则据此判断：

| 层 | 内容 | 例子 | 自动迁移可否删除 |
|---|---|---|---|
| A 不可再生 | 用户 authored 内容 | `projects`、`source_documents`、`chapters`、`episodes`、`segments`、`shots`、`split_snapshots`、画布节点与连线、`config.json`、`skills/`、`prompts/` | **否** |
| B 高成本可再生 | 花钱生成的素材 | `asset_images`、`outputs`、`media/` 下的图片与视频 | **否**（删除必须用户确认） |
| C 可重建 | 运行期状态 | `jobs`、`creation_canvas_runs`、`import_batches`、Electron 缓存、更新下载缓存、日志、临时文件 | 可以 |
| D 敏感 | 密钥 | `secrets.json` | 否 |

规则：

- 升级 / 启动迁移只能自动清理 C 层。
- A、B 层的删除只能来自用户明确操作：重置、导入备份覆盖、安装器勾选清空。
- 任何「格式升级需要清空旧数据」的改动，都不写成启动迁移，改成一次性的用户确认操作。
- 备份默认包含 A、B、D 层；C 层不备份。

## 结构约束

### 1. 三个根互不重叠

| 根 | 谁写 | 升级 / 构建能否触碰 |
|---|---|---|
| 程序根 | 安装器 / 构建 | 只能整体替换程序文件 |
| Electron 运行时根 | Chromium / Electron | 可清理，不含业务数据 |
| 数据根 | 主进程 | **不能删除、不能覆盖** |

`npm run clean` 只清 `release-*`、`preview-*.png`、`.tmp/`、`*.stale`，继续不包含数据根。开发数据从仓库迁出后，仓库内不再有个人数据。

### 2. 单一解析入口

新增一个纯 Node 的路径模块，Electron 与脚本共用：

- `src/platform/core/data-layout.mjs`：解析数据根、生成标准目录、判断路径是否在根内；
- `src/platform/core/data-layout.d.mts`：类型；
- `src/platform/core/data-paths.ts`：Electron 包装，提供 `dataRoot()`、`databaseFile()`、`mediaRoot()`、`configDir()`、`secretsPath()`、`skillsDir()`、`workflowsDir()`、`promptsDir()`。

优先级只有一条：

1. `STARMIX_DATA_DIR`（自检 / 发布验证 / 临时目录）；
2. 运行时默认：打包版 `%APPDATA%\starmix\data`，开发版 `%APPDATA%\starmix-dev\data`。

移除 `STARMIX_DB`、`STARMIX_MEDIA_DIR`、`STARMIX_CONFIG_DIR` 三个独立变量。所有 QA / 发版脚本改成只设 `STARMIX_DATA_DIR`，避免数据被拆散。

数据根写入 `.layout.json`，记录布局版本与 profile：

```json
{ "layout": 2, "profile": "prod", "createdAt": 1760000000000 }
```

`profile` 与运行环境不一致时，只允许只读启动，并提示路径，不执行迁移或重置。

### 3. 迁移只增不删

从现在起：

- 新增迁移不得对 A、B 层表执行 `DELETE FROM`、`DROP COLUMN`、清空目录。
- 需要换表结构时，用「建新表 → 迁移数据 → 保留旧表/旧列」的方式，旧数据至少保留一个版本周期。
- 已应用的 `0032_storyboard_format_v2.sql` 不能回改，登记为已知债务；它之后的迁移遵守新规。
- 确需清空数据时，提供独立入口，写清影响范围，由用户确认后执行，不放在启动路径上。

已落地的保护：`migration-policy.mjs` 登记破坏性迁移；旧库还有待执行的破坏性迁移时，启动前弹窗要求用户确认已备份，选「退出」则不执行迁移并关闭应用；`db:migrate` 也必须显式加 `--allow-destructive`。全新库没有旧数据，不受此限制。

### 4. 配置版本保护

- 任何配置字段变更都必须提升 `config.version`。
- 读取到 `version > 当前支持版本` 时：不解析、不改写、不落盘，提示「配置由更新版本的 Starmix 创建，请先升级应用」，并拒绝一切保存。
- 读取到旧版本时：按现有 `normalize` 迁移，保存仍走原子写。
- 损坏配置仍按现有逻辑改名 `.broken-<时间戳>` 后重建。

这样即使降级运行，也不会把新版配置改写成旧版能理解的子集。

### 5. 恢复用原子替换

`restoreBackup` 改成「先暂存、再改名替换」：

1. 解包到数据根内的临时目录并校验数据库与路径；
2. 关闭数据库、隧道、更新服务；
3. 把现有 `db/` 文件、`config/` 文件、`skills/`、`media/` 改名到 `data/backups/pre-restore-<时间戳>/`；
4. 把暂存内容改名到正式位置；
5. 任何一步失败，按相反顺序把旧数据改回来；
6. 成功后恢复前副本保留，由用户决定何时删除，不自动清理。

不再先 `rm -rf media` 再复制。

### 6. 更新与卸载边界

- electron-updater 安装包带 `--updated` 调起旧卸载器时，保持「绝不删数据」。
- 手动安装的「清空所有数据」勾选框仍然只提供一次确认，但文案写明「不可恢复」和新路径。
- 卸载器默认保留数据；只有用户勾选才删除 `%APPDATA%\starmix`。
- 安装器、卸载器里的路径不再写死文案，统一指向 `%APPDATA%\starmix\data`。

## 一次性迁移

改造上线后的首次启动执行，顺序固定：

1. 解析目标数据根；若已有有效 `db/starmix.db`，直接使用，旧位置原样保留，记录日志后结束。
2. 目标为空时：
   - 正式版：从 `%APPDATA%\starmix` 迁移 `starmix.db`、`media/`、`config.json`、`secrets.json`、`skills/`、`comfy-workflows/`、`prompts/`。
   - 开发版：从仓库 `data/` 迁移 `starmix.db`、`media/`；若开发数据根没有配置，从正式 `%APPDATA%\starmix` 一次性复制 `config.json`、`secrets.json`、`skills/`，之后不再关联。
3. 数据库用 `VACUUM INTO` 写出快照，校验 `PRAGMA integrity_check` 与 `projects / episodes / _migrations` 三张表存在后才替换。
4. 素材复制后比较文件数与总字节数；不一致就中止，不删除旧目录。
5. 写入 `.layout.json`，记录来源路径与时间。
6. **旧位置不删除**。需要清理时由用户在设置页看到路径后自行处理。
7. `.layout.json` 存在后不再回灌旧数据：应用内重置清空新库后，下次启动只建空库，不会把旧位置的数据重新搬回来。

若新旧两处都有数据且都有效：不自动合并，默认使用新数据根，设置页提示旧路径仍存在。

## 代码改动清单（已实施）

| 文件 | 改什么 |
|---|---|
| `src/platform/core/data-layout.mjs` / `.d.mts` | 新增：纯 Node 的根解析、目录生成、边界判断 |
| `src/platform/core/data-migration.mjs` / `.d.mts` | 新增：旧位置一次性迁移，只复制不删除 |
| `src/platform/core/data-startup.ts` | 新增：Electron 启动时选择旧位置并执行迁移 |
| `src/platform/core/migration-policy.mjs` / `.d.mts` | 新增：破坏性迁移清单与待执行判断 |
| `src/platform/core/data-paths.ts` | 新增：Electron 侧统一取值 |
| `src/platform/core/app-paths.ts` | 保留 `userDataRoot()` 供 Electron 运行时使用；不再承载业务数据路径 |
| `src/platform/core/db.ts` | 数据库路径改为 `dataRoot/db/starmix.db`；迁移前只允许非破坏性 |
| `src/platform/core/media-paths.ts` | 素材根改为 `dataRoot/media` |
| `src/platform/config/config.ts` / `secrets.ts` | 路径改为 `dataRoot/config/*`；加配置版本保护 |
| `src/platform/config/config-version.mjs` / `.d.mts` | 新增：配置版本闸门 |
| `src/platform/render/skills.ts` | 覆盖目录改为 `dataRoot/skills` |
| `src/platform/core/backup.ts` | 归档路径与数据根对齐；恢复改为原子替换 |
| `src/platform/core/reset.ts` / `reset-plan.mjs` | 清理目标改为数据根内的固定清单 |
| `src/platform/updater/updater.ts` | 保持更新元数据在运行时根（`userData/updater`），不放进个人数据根 |
| `src/main/index.ts` | 开发环境启动前 `app.setPath('userData', ...starmix-dev)`；打开库前执行布局迁移；破坏性迁移需用户确认 |
| `src/main/ipc.ts` | 设置页「打开目录」改为数据根 / 配置目录 |
| `db/migrate.mjs` | 默认路径改为 `STARMIX_DATA_DIR` 或显式参数，不再默认仓库 `data/` |
| `build/installer.nsh` | 文案与删除目标改为新数据根 |
| `scripts/qa/*.mjs`、`scripts/tools/release.mjs` | 三个路径变量合并为 `STARMIX_DATA_DIR` |
| `package.json` | 新增 `test:data-layout`，纳入 `npm test` |
| `docs/architecture/README.md` | 登记 `core` 职责变化；登记 0032 已知债务 |
| `docs/decisions/adr.md` | 实施后追加一条决策记录 |

## 验证

### 自动化

- `test:data-layout`：根解析优先级、`dev` / `prod` 默认值、所有子路径都在数据根内、边界判断、一次性迁移、双库不合并、重置后不回灌、损坏目标库中止、配置版本闸门、破坏性迁移拦截。
- `test:reset`：只删数据根内清单；数据根外的用户文件不动。
- `test:backup`：归档容器分块、校验、路径穿越与篡改检测。
- `test:theme-ui`：真实 Electron 启动、preload/IPC、隔离数据根下的主题自检。
- `test:installer`：更新卸载、`/PURGE`、`--updated` 与安装页编译。
- `npm run typecheck`、`npm test`、`npm run build` 已全部通过。

### 手工 / QA（建议后续复核）

1. 开发隔离：记录正式数据根的文件数与关键文件哈希；跑一轮 `npm run dev`，确认正式数据根无新增、无修改。
2. 升级迁移：装旧版 → 造项目与素材 → 装新版 → 确认项目、素材、配置、技能仍在，旧文件未被删除。
3. 降级配置：手工造一份 `version` 高于当前支持的 `config.json`，启动后确认不被改写并给出提示。
4. 恢复回滚：用缺少素材的备份导入并制造一次写入失败，确认旧素材仍在、失败原因写清。

## 风险与回退

| 风险 | 处理 |
|---|---|
| 迁移时数据库被占用 | 在 `openDatabase()` 之前执行；先 `VACUUM INTO`，不直接搬 WAL |
| Windows 文件锁 | 改名优先于删除；失败重试并如实报错 |
| 迁移中断 | 数据库先写 `.migrating`，校验通过才改名；旧目录不删，可手工改回 |
| 开发误用正式数据 | dev userData 与数据根独立；自检统一用 `STARMIX_DATA_DIR` 隔离 |
| 旧数据占用磁盘 | 设置页显示旧路径，由用户自行删除；不自动清理 |

回退：把 `STARMIX_DATA_DIR` 指回旧位置即可继续使用旧数据；代码回退后旧位置的文件仍在。

## 不做什么

- 不新增自动备份、定时备份或更新前全量备份（按用户决定）。
- 不做 OneDrive / 网盘同步适配。
- 不改密钥明文存储方式。
- 不做按项目拆目录；数据根仍是一个统一的库 + 素材目录。
- 不清理 Electron 缓存，除非用户主动重置或卸载。

## 已知债务

- `0032_storyboard_format_v2.sql` 是已应用的破坏性迁移，不能回改；后续迁移按「迁移只增不删」执行。
- `comfy-workflows/` 与 `prompts/` 是历史目录，保留迁移与导入兼容，暂不合并。
