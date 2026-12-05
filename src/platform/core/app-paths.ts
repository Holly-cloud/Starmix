// Electron 运行时根目录（缓存、会话、更新元数据）。
// 业务数据不放在这里：统一走 data-paths.ts 的数据根。
// 自检用 STARMIX_DATA_DIR 隔离业务数据；userData 由启动脚本单独指定。

import { app } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function userDataRoot(): string {
  return app.getPath('userData');
}

/**
 * 随应用发布的只读资源（迁移、技能、内置工作流）可能所在的根，按优先级排列。
 *
 * 不能只看 app.isPackaged：用 `electron <目录或脚本>` 启动时（npm run 的 Electron
 * 自检正是这样），Electron 返回 isPackaged=true，但资源其实还在仓库里。所以固定
 * 把三个根都列出来，由调用方拼相对路径后取第一个存在的：打包时 process.resourcesPath
 * 排第一，行为不变；开发/自检靠 appPath 与 cwd 兜底。
 */
export function resourceRoots(): string[] {
  const roots = [process.resourcesPath, app.getAppPath(), process.cwd()];
  return [...new Set(roots.filter((root): root is string => Boolean(root)))];
}

/**
 * 是否安装版运行时：安装包把应用代码打进 resources/app.asar；
 * 开发态 resources 下只有 Electron 自带的 default_app.asar。
 *
 * 用文件存在性而不是 app.isPackaged：`electron <目录或脚本>` 启动时（npm run
 * 的 Electron 自检正是这样）Electron 也会返回 isPackaged=true，按它判断会误认。
 */
export function isPackagedRuntime(): boolean {
  const resources = process.resourcesPath;
  if (!resources) return false;
  return existsSync(path.join(resources, 'app.asar')) || existsSync(path.join(resources, 'app'));
}
