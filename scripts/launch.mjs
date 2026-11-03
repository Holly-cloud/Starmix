// 启动器：先清掉 ELECTRON_RUN_AS_NODE，再交给 electron-vite。
//
// 某些终端环境（CI、部分 IDE 集成 shell）会预设 ELECTRON_RUN_AS_NODE=1，
// 那会让 Electron 退化成纯 Node 运行，主进程里 require('electron') 只拿到一个路径字符串，
// 表现为 "Cannot read properties of undefined (reading 'whenReady')"。
// 这里在子进程环境里删掉它，保证 npm run dev / start 在任何终端下行为一致。

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] ?? 'dev';
const bin = path.resolve('node_modules', 'electron-vite', 'bin', 'electron-vite.js');

if (!existsSync(bin)) {
  console.error('找不到 electron-vite，请先执行 npm install');
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(process.execPath, [bin, mode], { stdio: 'inherit', env });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
