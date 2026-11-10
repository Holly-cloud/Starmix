# 织星 Starmix

AI 短剧生产工作台（Electron + React + SQLite）。一条剧本从导入到成片走四步：**文 → 图 → 镜 → 画**。目录按这条流水线组织，看路径即可知道代码归属哪一环。

## 四条流水线

| 环节 | 做什么 | 主进程代码 | 界面 |
|---|---|---|---|
| **文** · 剧本 | 导入小说、拆分集、生成剧本稿 | `src/main/project/` `src/main/split/` | `views/ImportView` `views/ScriptView` |
| **图** · 资产 | 角色 / 道具 / 场景的造型版本与参考图 | `src/main/asset/` | `views/AssetsView` |
| **镜** · 分镜 | 段落与镜头、时长与机位、武戏 / H3 技能 | `src/main/split/` `src/main/shot/` | `views/ShotsView` |
| **画** · 成片 | 调视频后端生成，画布挑片导出 | `src/main/render/` `src/main/backend/` | `views/CanvasView` |

## 目录

```
src/
├─ main/            主进程：按流水线分 9 组
│  ├─ core/         入口、IPC 注册、路径、数据库、原子写、输入清洗
│  ├─ config/       配置与密钥（userData/config.json、secrets.json）
│  ├─ project/      项目、集、剧本、导入、查询
│  ├─ asset/        资产、造型版本、参考图、提示词
│  ├─ split/        拆镜：切块、规划、任务、上下文、审阅、来源快照
│  ├─ shot/         段落与镜头、资产绑定、content_hash
│  ├─ render/       视频生成、图像生成、LLM、任务队列、技能装载
│  ├─ backend/      视频后端：线上 API / 本地 ComfyUI 适配层
│  ├─ updater/      更新检查、局域网发布、地址归一
│  └─ qa/           界面自检流程（STARMIX_QA）
├─ preload/         contextBridge 暴露的 IPC 面
├─ shared/          主进程与界面共用的契约与纯逻辑（扁平，靠前缀分组）
│                   split-* / comfy-* / asset-* / video / contract
└─ renderer/src/    界面：App + views（页面）/ components（对话框等）/ lib

docs/              设计记录：decisions（ADR）/ plans / releases / architecture / proposals
skills/            生成技能：一个目录一套，skill.json + system.md + prompt.md
db/                migrations（SQL）+ lib（哈希）+ migrate / seed / verify
scripts/           test/（回归）qa/（界面自检）tools/（打包发布）support/（诊断）
resources/         ComfyUI 工作流模板，随包发布
design/            设计稿与图标；wuxi-src/ 是武戏技能的原始资料，应用不读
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
