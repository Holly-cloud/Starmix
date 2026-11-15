// 原子写：先写同目录临时文件，再 rename 覆盖。
// 目的不是性能，是避免写一半断电留下半份 JSON（配置与提示词都用它）。

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sleep = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export function writeFileAtomic(filePath: string, data: string, mode = 0o644): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { encoding: 'utf8', mode });
  // Windows 上杀毒/索引服务可能短暂持有刚写出的 tmp，rename 会偶发 EPERM；重试几次再放弃
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, filePath);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw error;
      sleep(20 * (attempt + 1));
    }
  }
}
