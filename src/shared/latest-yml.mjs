// latest.yml 的唯一实现。
//
// electron-updater 只认这一个文件：版本号、安装包文件名、体积、sha512（base64）。
// 打包脚本与「补生成」按钮都走这里，免得两处各算一遍、字段各差一点。
//
// 为什么不让 electron-builder 自己生成：本项目所有构建都带 --publish never，
// 而它只在配了 publish 渠道时才写 latest.yml。缺这个文件的表现很有迷惑性——
// 局域网上能连上、能看到目录里有安装包，客户端却永远报「已是最新」。

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { releaseVersion, updateVersion } from './version.mjs';

/**
 * 从安装包文件名读版本号。
 * 形如 织星Starmix-0.1.0-x64.exe → 0.1.0；带预发布后缀也能读（0.2.0-beta.1）。
 * 先去掉架构后缀再匹配，否则 -x64 会被当成预发布段。
 */
export function versionFromName(name) {
  const base = name.replace(/\.exe$/i, '').replace(/-(x64|ia32|arm64)$/i, '');
  const match = /-(\d+\.\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?)$/.exec(base);
  return match ? match[1] : null;
}

/**
 * 目录里该给谁写 latest.yml。
 * 优先用版本号对得上的那个；对不上（目录里堆了旧包）就取最新改过的，
 * 至少不会把一个去年留下的包说成新版。
 */
export function pickInstaller(dir, want) {
  if (!existsSync(dir)) return null;
  const all = readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.exe'));
  if (!all.length) return null;
  if (want) {
    const hit = all.find((name) => versionFromName(name) === releaseVersion(want));
    if (hit) return hit;
  }
  const newest = all
    .map((name) => ({ name, time: statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)[0];
  return newest ? newest.name : null;
}

/** sha512 用 base64，不是 hex——这是 updater 的既定格式，换了它认不出 */
export function sha512Base64(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    const stream = createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('base64')));
  });
}

/**
 * 在 dir 里写 latest.yml。返回写进去的事实，调用方拿去显示。
 * want 支持发行号与内部版本；清单中的 version 转为更新器接受的 SemVer。
 */
export async function writeLatestYml(dir, want) {
  const file = pickInstaller(dir, want);
  if (!file) throw new Error('这个目录里没有安装包（.exe）');

  const full = path.join(dir, file);
  const displayVersion = versionFromName(file) ?? (want ? releaseVersion(want) : null);
  const version = displayVersion ? updateVersion(displayVersion) : null;
  if (!version) throw new Error(`从文件名里读不出版本号：${file}`);

  const size = statSync(full).size;
  const blockmap = `${full}.blockmap`;
  const blockMapSize = existsSync(blockmap) ? statSync(blockmap).size : null;
  const sha512 = await sha512Base64(full);

  const lines = [
    `version: ${version}`,
    'files:',
    `  - url: ${file}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
  ];
  if (blockMapSize) lines.push(`    blockMapSize: ${blockMapSize}`);
  lines.push(`path: ${file}`, `sha512: ${sha512}`);
  if (blockMapSize) lines.push(`blockMapSize: ${blockMapSize}`);
  lines.push(`releaseDate: ${new Date().toISOString()}`);

  writeFileSync(path.join(dir, 'latest.yml'), `${lines.join('\n')}\n`, 'utf8');
  return { file, version, size, blockMapSize };
}
