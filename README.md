# 织星 Starmix

这是个vide coding项目，正在努力跟上agent大人的脚步。

AI 短剧生产工作台（Electron + React + SQLite）。一条剧本从导入到成片走四步：文 → 图 → 镜 → 画。

```bash
npm run dev     # 开发运行
npm run build   # 类型检查 + 构建
npm test        # 全部回归
npm run pack    # 打包到 release/
```

程序与个人数据分开：正式版数据在 `%APPDATA%\starmix\data`，开发版在 `%APPDATA%\starmix-dev\data`，都不在仓库里。自检脚本必须用 `STARMIX_DATA_DIR` 指向临时目录。

改代码前先读 `AGENTS.md`；目录职责见 `docs/architecture/README.md`。
