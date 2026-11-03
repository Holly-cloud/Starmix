// 提示词注册表。
//
// 两层：
//   prompts/<id>.md           内置版本（随应用发布，只读）
//   <userData>/prompts/<id>.md 用户覆盖（可在线编辑，优先于内置）
//
// 版本号 = 实际生效内容的 sha256 前 8 位。改了覆盖文件，版本就变，
// 之后生成的产物会记下新版本，旧产物仍保留旧版本——这是可回溯的前提。

import { app } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { PromptDetail, PromptListItem, PromptSaveResult } from '../shared/contract';
import { userDataRoot } from './app-paths';
import { writeFileAtomic } from './atomic';

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const MAX_PROMPT_CHARS = 200_000;

export interface PromptTemplate {
  id: string;
  text: string;
  /** 内容指纹即版本号：改一个字就换版本，不依赖 git */
  version: string;
  filePath: string;
}

export function promptsRoot(): string {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'prompts')]
    : [path.join(app.getAppPath(), 'prompts'), path.join(process.cwd(), 'prompts')];
  const found = candidates.find((dir) => existsSync(dir));
  if (!found) throw new Error(`找不到提示词目录，已尝试：${candidates.join('、')}`);
  return found;
}

function overridesRoot(): string {
  return path.join(userDataRoot(), 'prompts');
}

export function promptsOverrideDir(): string {
  return overridesRoot();
}

function overridePath(id: string): string {
  return path.join(overridesRoot(), `${id}.md`);
}

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error('提示词标识不合法');
}

function digest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);
}

function versionOf(id: string, text: string): string {
  return `${id}@${digest(text)}`;
}

function titleOf(text: string, id: string): string {
  const match = text.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim() || id;
}

function charCount(text: string): number {
  return Array.from(text).length;
}

function builtinPath(id: string): string {
  return path.join(promptsRoot(), `${id}.md`);
}

function readBuiltin(id: string): string {
  const file = builtinPath(id);
  if (!existsSync(file)) throw new Error(`找不到提示词：${id}`);
  return readFileSync(file, 'utf8');
}

function effectivePath(id: string): string {
  const custom = overridePath(id);
  return existsSync(custom) ? custom : builtinPath(id);
}

function effectiveText(id: string): string {
  return readFileSync(effectivePath(id), 'utf8');
}

function builtinIds(): string[] {
  return readdirSync(promptsRoot())
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -3))
    .filter((id) => ID_PATTERN.test(id))
    .sort();
}

/**
 * 把 {{key}} 换成值。用函数式替换而不是字符串替换：
 * 剧本正文里出现 $& / $' 这类片段时，字符串替换会把它们当成替换模式展开。
 */
export function renderPrompt(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

/** 生成用：永远读「实际生效」的那一份 */
export function loadPrompt(id: string): PromptTemplate {
  assertId(id);
  if (!existsSync(builtinPath(id))) throw new Error(`找不到提示词文件：${builtinPath(id)}`);
  const filePath = effectivePath(id);
  const text = readFileSync(filePath, 'utf8');
  return { id, text, version: versionOf(id, text), filePath };
}

export function listPrompts(): PromptListItem[] {
  return builtinIds().map((id) => {
    const file = effectivePath(id);
    const text = readFileSync(file, 'utf8');
    const stat = statSync(file);
    return {
      id,
      title: titleOf(text, id),
      version: versionOf(id, text),
      source: file === builtinPath(id) ? 'builtin' : 'override',
      chars: charCount(text),
      updatedAt: Math.round(stat.mtimeMs),
    };
  });
}

export function readPrompt(id: string): PromptDetail {
  assertId(id);
  const builtin = readBuiltin(id);
  const file = effectivePath(id);
  const text = readFileSync(file, 'utf8');
  const stat = statSync(file);
  return {
    id,
    title: titleOf(text, id),
    version: versionOf(id, text),
    builtinVersion: versionOf(id, builtin),
    source: file === builtinPath(id) ? 'builtin' : 'override',
    chars: charCount(text),
    updatedAt: Math.round(stat.mtimeMs),
    text,
    builtinText: builtin,
  };
}

export function savePrompt(id: string, next: string): PromptSaveResult {
  assertId(id);
  if (!existsSync(builtinPath(id))) throw new Error(`找不到提示词：${id}`);
  if (typeof next !== 'string') throw new Error('提示词内容不合法');

  const text = next.replace(/\r\n/g, '\n');
  if (!text.trim()) throw new Error('提示词不能为空');
  if (charCount(text) > MAX_PROMPT_CHARS) throw new Error('提示词太长了');

  const previousVersion = versionOf(id, effectiveText(id));
  const builtin = readBuiltin(id);

  if (text === builtin) {
    // 改回与内置一致时删掉覆盖文件：不留一份「看起来改过其实没改」的副本
    if (existsSync(overridePath(id))) rmSync(overridePath(id));
    return { version: versionOf(id, builtin), previousVersion, source: 'builtin' };
  }

  mkdirSync(overridesRoot(), { recursive: true });
  writeFileAtomic(overridePath(id), text, 0o644);
  return { version: versionOf(id, text), previousVersion, source: 'override' };
}

export function resetPrompt(id: string): PromptSaveResult {
  assertId(id);
  const builtin = readBuiltin(id);
  const previousVersion = versionOf(id, effectiveText(id));
  if (existsSync(overridePath(id))) rmSync(overridePath(id));
  return { version: versionOf(id, builtin), previousVersion, source: 'builtin' };
}

export function promptsDirForReveal(): string {
  // 总是打开真正生效的目录：没有覆盖文件时也先把目录建出来，
  // 避免用户被带到只读的内置目录去改。
  mkdirSync(overridesRoot(), { recursive: true });
  return overridesRoot();
}
