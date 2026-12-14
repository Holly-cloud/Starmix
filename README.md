# 织星 Starmix

这是个vide coding项目，正在努力跟上agent大人的脚步。

AI 短剧生产工作台（Electron + React + SQLite）。一条剧本从导入到成片走四步：文 → 图 → 镜 → 画。

## 首次 clone 后装依赖

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run prepare
node node_modules/electron/install.js
npm run canvas:build
```

`npm ci` 必须带 `--ignore-scripts`。better-sqlite3 的包里没有 install 脚本却带了 `binding.gyp`，npm 会因此默认跑 `node-gyp rebuild` 做源码编译，要求本机有 Python 和编译工具链；而它的预编译产物就在包内 `prebuilds/`（如 `win32-x64.node`），不编译也能正常加载。

代价是这条命令也跳过了两个本该自动跑的脚本，所以要手动补后两步：

- `npm run prepare`：设 `git config core.hooksPath .githooks`，不设就没有 pre-commit 的结构回归。
- `node node_modules/electron/install.js`：下载 Electron 二进制。`npm test` 用不到它，但 `npm run dev` 和 `scripts/qa/` 下的界面自检要。
- `npm run canvas:build`：把 `vendor/ai-canvas` 的前端构建到 `resources/canvas`，创作画布窗口加载的就是这份产物（不进仓库）；首次会自动安装 vendor 目录的依赖，需要联网。`npm run dev` 发现产物缺失会自动补建一次，手动跑一遍可以先暴露网络或依赖问题。

## 常用命令

```bash
npm run dev          # 开发运行（缺画布产物时自动构建一次）
npm run canvas:build # 只重建创作画布产物
npm run build        # 类型检查 + 构建
npm test             # 全部回归
npm run pack         # 打包到 release/
```

程序与个人数据分开：正式版数据在 `%APPDATA%\starmix\data`，开发版在 `%APPDATA%\starmix-dev\data`，都不在仓库里。自检脚本必须用 `STARMIX_DATA_DIR` 指向临时目录。

改代码前先读 `AGENTS.md`；目录职责见 `docs/architecture/README.md`。
