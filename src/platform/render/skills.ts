// 技能注册表：一个技能 = 一个文件夹。
//
//   skills/<id>/            内置（随应用发布，只读）
//   <userData>/skills/<id>/ 用户编辑后的覆盖（优先，按文件覆盖）
//
// 一次「能力」需要的所有东西都在文件夹里，不是散在代码里：
//   skill.json      能力声明：任务槽位、变量、依赖、产出、要哪些文件
//   system.md       系统指令
//   prompt.md       用户消息模板（{{变量}}）
//   modes.md        段落库（可选，按选择拼进 prompt）
//   contract.json   输出契约（JSON Schema，可选）
//   checks.json     跨字段检查器（可选，声明式，不执行脚本）
//
// 版本号 = 生效内容的 sha256 前 8 位（含 manifest 与所有文件）。
// 换一套提示词，版本就变；产物里记的是这个号，旧产物仍能说清用了哪版。

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { SkillDetail, SkillFileDetail, SkillSaveResult, SkillSummary } from '../contract';
import { parseModeSections } from './skill-sections.mjs';
import { parseExtensionCatalog } from './skill-extensions.mjs';
import type { SkillExtension } from './skill-extensions.mjs';
import { resourceRoots, userDataRoot } from '../core/app-paths';
import { writeFileAtomic } from '../core/atomic';
import { KNOWN_CHECKS as CHECK_TYPES } from './skill-checks.mjs';
import { loadConfig, writeConfig } from '../config/config';

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const FILE_PATTERN = /^[a-z0-9][a-z0-9.-]*\.(md|json)$/;

export type SkillKind = 'json' | 'text';

export interface SkillManifest {
  id: string;
  label: string;
  /** 能力槽位：同一个 task 可以有多个技能，同一时间只有一个生效 */
  task: string;
  version: string;
  kind: SkillKind;
  system: string;
  prompt: string;
  /** 工作台里可以打开编辑的文件 */
  files: string[];
  /** prompt.md 里允许出现的变量；对不上会在加载期报 */
  vars: string[];
  /** 段落库文件（可选） */
  sections?: string;
  /** 段落库里必须存在的键（可选） */
  requiredSections?: string[];
  contract?: string;
  checks?: string;
  /** 专项资料清单（可选）；只做按需加载，不随技能正文整包注入 */
  extensions?: string;
  requires?: string[];
  provides?: string[];
}

export interface LoadedSkill {
  manifest: SkillManifest;
  system: string;
  prompt: string;
  sections: string | null;
  contract: unknown | null;
  checks: unknown[] | null;
  /** 已解析的专项资料清单；默认不选中任何一条 */
  extensions: SkillExtension[] | null;
  version: string;
}

/** 技能随域存放：全局 skills 与拆镜域 skills 都是内置根，用户覆盖目录优先 */
function skillsRoots(): string[] {
  // 打包后是 resources 下的扁平目录；开发态在 src/features 里。两套都列，按存在取。
  const rels = [
    'skills',
    path.join('src', 'features', 'split', 'skills'),
    path.join('src', 'features', 'asset', 'extract', 'skills'),
    path.join('src', 'features', 'asset', 'generate', 'skills'),
    path.join('src', 'features', 'creation-canvas', 'skills'),
    'split-skills',
    'asset-extract-skills',
    'asset-generate-skills',
    'creation-canvas-skills',
  ];
  const roots: string[] = [];
  for (const base of resourceRoots()) for (const rel of rels) {
    const dir = path.join(base, rel);
    if (existsSync(dir) && !roots.includes(dir)) roots.push(dir);
  }
  if (!roots.length) throw new Error('找不到技能目录，请确认安装完整');
  return roots;
}

function overridesRoot(): string {
  return path.join(userDataRoot(), 'skills');
}

export function skillsOverrideDir(): string {
  mkdirSync(overridesRoot(), { recursive: true });
  return overridesRoot();
}

function builtinDir(id: string): string {
  const hit = skillsRoots().map((root) => path.join(root, id)).find((dir) => existsSync(dir));
  if (!hit) throw new Error(`找不到内置技能 ${id}`);
  return hit;
}

function overrideDir(id: string): string {
  return path.join(overridesRoot(), id);
}

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error('技能标识不合法');
}

function assertFile(name: string): void {
  if (!FILE_PATTERN.test(name)) throw new Error('文件名不合法');
}

function digest(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);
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

function readText(file: string): string {
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

/** 内置与覆盖按文件合并：改过哪几个文件，就只有哪几个是覆盖版 */
function effectivePath(id: string, name: string): string | null {
  const custom = path.join(overrideDir(id), name);
  if (existsSync(custom)) return custom;
  const builtin = path.join(builtinDir(id), name);
  if (existsSync(builtin)) return builtin;
  return null;
}

function effectiveText(id: string, name: string): string | null {
  const file = effectivePath(id, name);
  return file ? readText(file) : null;
}

function readBuiltinManifest(id: string): SkillManifest {
  const file = path.join(builtinDir(id), 'skill.json');
  if (!existsSync(file)) throw new Error(`技能 ${id} 缺少 skill.json`);
  const parsed = JSON.parse(readText(file)) as Partial<SkillManifest>;
  return {
    id,
    label: String(parsed.label ?? id),
    task: String(parsed.task ?? id),
    version: String(parsed.version ?? '1.0.0'),
    kind: parsed.kind === 'text' ? 'text' : 'json',
    system: String(parsed.system ?? 'system.md'),
    prompt: String(parsed.prompt ?? 'prompt.md'),
    files: Array.isArray(parsed.files) ? parsed.files.map(String) : ['system.md', 'prompt.md'],
    vars: Array.isArray(parsed.vars) ? parsed.vars.map(String) : [],
    sections: parsed.sections ? String(parsed.sections) : undefined,
    requiredSections: Array.isArray(parsed.requiredSections) ? parsed.requiredSections.map(String) : undefined,
    contract: parsed.contract ? String(parsed.contract) : undefined,
    checks: parsed.checks ? String(parsed.checks) : undefined,
    extensions: parsed.extensions ? String(parsed.extensions) : undefined,
    requires: Array.isArray(parsed.requires) ? parsed.requires.map(String) : [],
    provides: Array.isArray(parsed.provides) ? parsed.provides.map(String) : [],
  };
}

function builtinIds(): string[] {
  const ids = new Set<string>();
  for (const root of skillsRoots()) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && ID_PATTERN.test(entry.name)) ids.add(entry.name);
    }
  }
  return [...ids]
    .filter((id) => existsSync(path.join(builtinDir(id), 'skill.json')))
    .sort();
}

const KNOWN_CHECKS = CHECK_TYPES;

/** 加载期校验：坏技能要在装上之前就被拦住，不能等到点「开始」才炸 */
function inspect(id: string, manifest: SkillManifest): string[] {
  const issues: string[] = [];

  for (const name of manifest.files) {
    if (!existsSync(path.join(builtinDir(id), name)) && !existsSync(path.join(overrideDir(id), name))) {
      issues.push(`缺文件 ${name}`);
    }
  }

  const prompt = effectiveText(id, manifest.prompt);
  if (prompt === null) {
    issues.push(`缺主提示词 ${manifest.prompt}`);
  } else {
    const used = new Set([...prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
    const declared = new Set(manifest.vars);
    const undeclared = [...used].filter((key) => !declared.has(key));
    const unused = [...declared].filter((key) => !used.has(key));
    if (undeclared.length) issues.push(`提示词用了未声明的变量：${undeclared.join('、')}`);
    if (unused.length) issues.push(`声明了但提示词没用：${unused.join('、')}`);
  }

  if (manifest.sections) {
    const text = effectiveText(id, manifest.sections);
    if (text === null) {
      issues.push(`缺段落库 ${manifest.sections}`);
    } else if (manifest.requiredSections?.length) {
      const present = new Set(Object.keys(parseModeSections(text)));
      const missing = manifest.requiredSections.filter((key) => !present.has(key));
      if (missing.length) issues.push(`段落库缺少：${missing.join('、')}`);
    }
  }

  for (const name of [manifest.contract, manifest.checks]) {
    if (!name) continue;
    const text = effectiveText(id, name);
    if (text === null) {
      issues.push(`缺文件 ${name}`);
      continue;
    }
    try {
      JSON.parse(text);
    } catch {
      issues.push(`${name} 不是合法 JSON`);
    }
  }

  if (manifest.extensions) {
    const text = effectiveText(id, manifest.extensions);
    if (text === null) {
      issues.push(`缺文件 ${manifest.extensions}`);
    } else {
      try {
        parseExtensionCatalog(text);
      } catch (cause) {
        issues.push(`${manifest.extensions}：${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }

  const checksText = manifest.checks ? effectiveText(id, manifest.checks) : null;
  if (checksText) {
    try {
      const parsed = JSON.parse(checksText) as {
        checks?: Array<{ type?: string; path?: string; ref?: string; phrases?: unknown[] }>;
      };
      for (const check of parsed.checks ?? []) {
        if (!check.type || !KNOWN_CHECKS.has(check.type)) {
          issues.push(`未知检查器 ${check.type ?? '(空)'}，只认 ${[...KNOWN_CHECKS].join('/')}`);
          continue;
        }
        // 参数写漏了不会报错，只会静默不检查——那比报错更糟
        if (check.type === 'noPhrases' && !(check.phrases?.length)) {
          issues.push('检查器 noPhrases 没给 phrases，等于不检查');
        }
        if ((check.type === 'arrayLengthEq' || check.type === 'sumEq' || check.type === 'subsetOf' || check.type === 'eachIn')
          && (!check.path || !check.ref)) {
          issues.push(`检查器 ${check.type} 缺少 path 或 ref`);
        }
      }
    } catch {
      // JSON 不合法上面已经报过
    }
  }

  return issues;
}

function versionOf(id: string, manifest: SkillManifest): string {
  const parts = [JSON.stringify(manifest)];
  for (const name of manifest.files) {
    parts.push(`${name}\u0000${effectiveText(id, name) ?? ''}`);
  }
  if (manifest.extensions) {
    parts.push(`${manifest.extensions}\u0000${effectiveText(id, manifest.extensions) ?? ''}`);
  }
  return `${id}@${digest(parts.join('\u0001'))}`;
}

function activeMap(): Record<string, string> {
  return loadConfig().skills.active;
}

/** 当前任务槽位生效的技能：配置里指定的那个；没指定就用同名技能 */
export function activeSkillId(task: string): string {
  const picked = activeMap()[task];
  if (picked && builtinIds().includes(picked)) return picked;
  return builtinIds().find((id) => readBuiltinManifest(id).task === task) ?? task;
}

export function listSkills(): SkillSummary[] {
  const active = activeMap();
  return builtinIds().map((id) => {
    const manifest = readBuiltinManifest(id);
    const issues = inspect(id, manifest);
    const files: SkillFileDetail[] = manifest.files.map((name) => ({
      name,
      text: effectiveText(id, name) ?? '',
      overridden: existsSync(path.join(overrideDir(id), name)),
    }));
    return {
      id,
      label: manifest.label,
      task: manifest.task,
      version: versionOf(id, manifest),
      kind: manifest.kind,
      active: (active[manifest.task] ?? id) === id,
      issues,
      files,
      vars: manifest.vars,
      requires: manifest.requires ?? [],
      provides: manifest.provides ?? [],
    };
  });
}

export function readSkill(id: string): SkillDetail {
  assertId(id);
  const manifest = readBuiltinManifest(id);
  const files: SkillFileDetail[] = manifest.files.map((name) => ({
    name,
    text: effectiveText(id, name) ?? '',
    overridden: existsSync(path.join(overrideDir(id), name)),
  }));
  return {
    id,
    label: manifest.label,
    task: manifest.task,
    version: versionOf(id, manifest),
    kind: manifest.kind,
    active: activeSkillId(manifest.task) === id,
    issues: inspect(id, manifest),
    files,
    vars: manifest.vars,
    requires: manifest.requires ?? [],
    provides: manifest.provides ?? [],
  };
}

export function saveSkillFile(id: string, name: string, text: string): SkillSaveResult {
  assertId(id);
  assertFile(name);
  const manifest = readBuiltinManifest(id);
  if (!manifest.files.includes(name)) throw new Error(`${name} 不在这个技能的可编辑清单里`);
  if (typeof text !== 'string') throw new Error('内容不合法');

  const next = text.replace(/\r\n/g, '\n');
  const builtin = existsSync(path.join(builtinDir(id), name)) ? readText(path.join(builtinDir(id), name)) : null;

  if (builtin !== null && next === builtin) {
    // 改回与内置完全一致：删掉覆盖文件，不留「看着改过其实没改」的副本
    const custom = path.join(overrideDir(id), name);
    if (existsSync(custom)) rmSync(custom);
    return { version: versionOf(id, manifest), issues: inspect(id, manifest), overridden: false };
  }

  mkdirSync(overrideDir(id), { recursive: true });
  writeFileAtomic(path.join(overrideDir(id), name), next, 0o644);
  return { version: versionOf(id, manifest), issues: inspect(id, manifest), overridden: true };
}

export function resetSkillFile(id: string, name: string): SkillSaveResult {
  assertId(id);
  assertFile(name);
  const manifest = readBuiltinManifest(id);
  const custom = path.join(overrideDir(id), name);
  if (existsSync(custom)) rmSync(custom);
  return { version: versionOf(id, manifest), issues: inspect(id, manifest), overridden: false };
}

export function activateSkill(task: string, id: string): void {
  assertId(id);
  const manifest = readBuiltinManifest(id);
  if (manifest.task !== task) throw new Error(`${id} 的槽位是 ${manifest.task}，不是 ${task}`);
  const config = loadConfig();
  config.skills.active[task] = id;
  writeConfig(config);
}

function requireSkill(id: string): LoadedSkill {
  const manifest = readBuiltinManifest(id);
  const issues = inspect(id, manifest);
  if (issues.length) throw new Error(`技能 ${id} 不可用：${issues.join('；')}`);

  const checksText = manifest.checks ? effectiveText(id, manifest.checks) : null;
  const contractText = manifest.contract ? effectiveText(id, manifest.contract) : null;
  const extensionsText = manifest.extensions ? effectiveText(id, manifest.extensions) : null;

  return {
    manifest,
    system: effectiveText(id, manifest.system) ?? '',
    prompt: effectiveText(id, manifest.prompt) ?? '',
    sections: manifest.sections ? effectiveText(id, manifest.sections) : null,
    contract: contractText ? JSON.parse(contractText) : null,
    checks: checksText ? (JSON.parse(checksText) as { checks?: unknown[] }).checks ?? [] : null,
    extensions: extensionsText ? parseExtensionCatalog(extensionsText) : null,
    version: versionOf(id, manifest),
  };
}

/** 生成用：按槽位取当前生效的技能；坏技能在这里就被拒绝，不会带着空提示词发出去 */
export function skillForTask(task: string): LoadedSkill {
  return requireSkill(activeSkillId(task));
}
