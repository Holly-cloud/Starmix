// API Key 存储。
//
// 当前选择是「明文文件」（用户决定）：可手动改、可随配置备份、换机可用。
// 代价是任何能读用户目录的程序都能拿到——界面上会明确提示，不假装它安全。
//
// 不进数据库、不进渲染进程、不进日志；只在本模块与 providers 层之间流动。
// 将来若要换成 safeStorage 加密，只改本文件，契约与调用方都不用动。

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { userDataRoot } from '../core/app-paths';
import { writeFileAtomic } from '../core/atomic';

interface SecretsFile {
  v: 1;
  storage: 'plain';
  items: Record<string, string>;
}

export function secretsPath(): string {
  return path.join(userDataRoot(), 'secrets.json');
}

export function loadSecrets(): Record<string, string> {
  const file = secretsPath();
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SecretsFile>;
    if (!raw.items || typeof raw.items !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [id, value] of Object.entries(raw.items)) {
      if (typeof value === 'string' && value.trim()) out[id] = value.trim();
    }
    return out;
  } catch {
    // 文件损坏时按「没有密钥」处理，界面上会显示未配置，不会让应用起不来
    return {};
  }
}

export function saveSecrets(items: Record<string, string>): void {
  const body: SecretsFile = { v: 1, storage: 'plain', items };
  // 0600 在 macOS / Linux 上生效；Windows 只认只读位，实际保护来自用户目录的 ACL
  writeFileAtomic(secretsPath(), `${JSON.stringify(body, null, 2)}\n`, 0o600);
}

export function setSecret(providerId: string, apiKey: string): void {
  const items = loadSecrets();
  const value = apiKey.trim();
  if (value) items[providerId] = value;
  else delete items[providerId];
  saveSecrets(items);
}

export function removeSecret(providerId: string): void {
  const items = loadSecrets();
  if (!(providerId in items)) return;
  delete items[providerId];
  saveSecrets(items);
}

/** 只给界面看尾巴四位，用于辨认是哪把 Key；不返回完整密钥 */
export function hintKey(apiKey: string | undefined): string | null {
  if (!apiKey) return null;
  return apiKey.length > 8 ? `…${apiKey.slice(-4)}` : '已配置';
}
