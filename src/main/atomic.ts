// 原子写：先写同目录临时文件，再 rename 覆盖。
// 目的不是性能，是避免写一半断电留下半份 JSON（配置与提示词都用它）。

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function writeFileAtomic(filePath: string, data: string, mode = 0o644): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { encoding: 'utf8', mode });
  renameSync(tmp, filePath);
}
