// 个人数据根的 Electron 侧入口。
// 业务数据只从这里取路径，不要在别处直接拼 userData / data / media。

import { dataLayout, resolveDataRoot } from './data-layout.mjs';
import { userDataRoot } from './app-paths';

export function dataRoot(): string {
  return resolveDataRoot({ userData: userDataRoot() });
}

export function dataPaths(): ReturnType<typeof dataLayout> {
  return dataLayout(dataRoot());
}

export function configDir(): string {
  return dataPaths().configDir;
}

export function configFile(): string {
  return dataPaths().config;
}

export function secretsFile(): string {
  return dataPaths().secrets;
}

export function skillsDir(): string {
  return dataPaths().skills;
}
