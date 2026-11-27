# 织星 Starmix

AI 短剧生产工作台（Electron + React + SQLite）。一条剧本从导入到成片走四步：**文 → 图 → 镜 → 画**。目录按这条流水线组织，看路径即可知道代码归属哪一环。

## 四条流水线

| 环节 | 做什么 | 主进程代码 | 界面 |
|---|---|---|---|
| **文** · 剧本 | 导入小说、拆分集、生成剧本稿 | `src/features/project/` `src/features/script/` `src/features/split/` | `HomeView` `ImportView` `ScriptView` |
| **图** · 资产 | 资产提取、造型版本、全局风格、生图提示词与参考图 | `src/features/asset/extract/` `src/features/asset/generate/` | `AssetWorkspace` |
| **镜** · 分镜 | 段落与镜头、时长与机位、武戏 / H3 技能 | `src/features/split/` `src/features/canvas/` | `ShotsView` `SplitDialog` |
| **画** · 成片 | 调视频后端生成，画布挑片导出 | `src/features/canvas/` `src/platform/render/` `src/platform/video/` `src/platform/comfy/` | `CanvasView` |

## 目录

```
src/
├─ features/        业务域：每个域自带 main / renderer / skills / test
│  ├─ asset/        资产域：contract + extract/（档案与提取）+ generate/（风格、提示词、出图）
│  ├─ canvas/       段落镜头、视频生成、成片画布
│  ├─ project/      项目、集、导入与查询
│  ├─ script/       剧本稿转换
│  └─ split/        拆镜：切块、规划、任务、上下文、审阅、来源快照
├─ platform/        平台能力：跨域复用，不承载具体业务规则
│  ├─ contract.ts   主进程与界面共用的 IPC 契约
│  ├─ core/         入口、IPC 注册、路径、数据库、原子写、输入清洗
│  ├─ config/       配置与密钥（userData/config.json、secrets.json）
│  ├─ comfy/        ComfyUI 适配层：连接、协议实现与内置工作流（h3-i2v）
│  ├─ video/        视频后端接口与注册表（线上 API / 本地 ComfyUI 共用的壳）
│  ├─ render/       LLM、图像/视频任务队列、技能装载
│  ├─ updater/      更新检查、局域网发布、地址归一
│  └─ qa/           界面自检流程（STARMIX_QA）
├─ preload/         contextBridge 暴露的 IPC 面
└─ renderer/        界面入口：index.html（主窗口）+ creation.html（创作画布独立窗口）
   └─ src/          App + 跨域页面（设置、任务、工作台、更新）

docs/              设计记录：decisions（ADR）/ plans / releases / architecture / proposals
skills/            跨域全局技能（novel-to-screenplay）；域内技能随 features 存放
db/                migrations（SQL）+ lib（哈希）+ migrate / seed / verify
scripts/           test/（回归）qa/（界面自检）tools/（打包发布）support/（诊断）
resources/         ComfyUI 内置工作流（唯一一套，随包发布）
design/            设计稿与图标；wuxi-src/ 是武戏技能原始资料，comfy/ 是内置工作流的桌面版源文件，应用都不读
build/             安装器脚本 installer.nsh
data/              运行期数据：starmix.db 与 media/（不入库）
```

## 命令

```
npm run dev            开发运行
npm run build          类型检查 + 构建
npm test               全部回归（含版本、拆镜、视频、ComfyUI、数据库校验）
npm run pack           正式打包 → release/
npm run clean          回收构建与自检产物（可加 -- --dry-run 先看清单）
```

界面自检：`STARMIX_QA=<流程名> npm run dev`，截图落在 `.tmp/qa/`。

## 约定

- 配置、密钥、用户改造过的技能都在 `userData/`，不在仓库里。
- 自检脚本必须用 `STARMIX_CONFIG_DIR` 指向临时目录，不得写真实配置。
- 改拆镜、生成、技能的行为前先读 `docs/decisions/adr.md` 对应小节，再读同目录的 plan。
