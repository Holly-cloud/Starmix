import type { ScriptSource } from '../../../../platform/contract.ts';

export type SplitEngineId = 'classic' | 'novel';

export interface SplitEngine {
  id: SplitEngineId;
  label: string;
  sourceKind: ScriptSource;
  sourceField: 'screenplay_text' | 'script_text';
  targets: number[];
  skillTask: string;
  allowsCombat: boolean;
  shotPacing: 'classic';
}

export const DEFAULT_SPLIT_ENGINE: SplitEngineId;
export const SPLIT_ENGINES: readonly SplitEngine[];

export function splitEngines(): SplitEngine[];
export function getSplitEngine(id: string): SplitEngine;
export function assertSplitTarget(id: string, target: number): SplitEngine;
export function resolveEngineSkillTask(id: string): string;
export function engineAllowsCombat(id: string): boolean;
