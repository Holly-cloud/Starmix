export interface CheckRule {
  type: string;
  /** 不给就是 warn：拦写入的事由 problem 通道负责，检查器默认只提醒 */
  level?: 'must' | 'warn';
  message?: string;
  /** 字段类：要检查的路径，支持 `shots` 与 `shots[].action` */
  path?: string;
  /** 字段类：比对值从上下文取 */
  ref?: string;
  /** 文本类：要扫的镜头字段 */
  fields?: string[];
  /** 文本类：禁用说法 */
  phrases?: string[];
  /** 文本类：否定句豁免（「不是一条带子」是故意写的） */
  allowNegated?: boolean;
  /** 文本类：长度区间 */
  min?: number;
  max?: number;
  /** 镜头方位：允许的方位词 */
  sides?: string[];
  /** 时长：单镜区间（毫秒） */
  minMs?: number;
  maxMs?: number;
}

export interface CheckShot {
  seq: number;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  cast?: string[];
}

export interface CheckSubject {
  title: string;
  shots: CheckShot[];
}

export interface CheckContext {
  expectedShots?: number;
  targetMs?: number;
  assetNames?: string[];
  shotSizes?: string[];
}

export interface CheckIssue {
  rule: string;
  level: 'must' | 'warn';
  message: string;
  /** 出在第几镜；段级问题为空 */
  shotSeq: number | null;
}

export const KNOWN_CHECKS: Set<string>;

export function runChecks(
  rules: CheckRule[] | null | undefined,
  subject: CheckSubject,
  context?: CheckContext,
): CheckIssue[];

import type { SplitFactPlan, SplitBlock, SplitSourceSpan, SplitSnapshotAsset, SplitPriorContext, SplitItemInput, SplitBlockFacts, SplitSegmentDraft } from '../../../platform/contract';
export function validateFactPlan(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[], assets?: SplitSnapshotAsset[], priorContext?: SplitPriorContext): string[];
export function validateSplitCoverage(items: SplitItemInput[], blocks: SplitBlock[], snapshotId: string, options?: { allowPartial?: boolean }): void;
export function validatePlannedDraft(draft: Pick<SplitSegmentDraft, 'shots'>, facts: SplitBlockFacts, block: SplitBlock & { sourceSpanIds: string[] }, plan: SplitFactPlan, assets: SplitSnapshotAsset[]): string[];
export function validateStoryBeats(plan: SplitFactPlan, spans: SplitSourceSpan[]): string[];
export function validateStoryGrouping(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[]): string[];
