export type SkillExtensionKind = 'genre' | 'module';

export interface SkillExtension {
  id: string;
  label: string;
  kind: SkillExtensionKind;
  group: string;
  hint: string;
  parentId: string | null;
  body: string;
}

export interface SkillExtensionOption {
  id: string;
  label: string;
  kind: SkillExtensionKind;
  group: string;
  hint: string;
  parentId: string | null;
}

export interface SkillExtensionPick {
  genre: string | null;
  /** 用户显式选中的模块（不含自动补上的父模块） */
  modules: string[];
  /** 实际进入提示词的模块（含父模块） */
  effectiveModules: string[];
  items: SkillExtension[];
  text: string;
}

export function parseExtensionCatalog(text: string): SkillExtension[];
export function publicExtensions(items: SkillExtension[]): SkillExtensionOption[];
export function pickExtensions(
  items: SkillExtension[],
  selected?: { genre?: string | null; modules?: string[] },
): SkillExtensionPick;
