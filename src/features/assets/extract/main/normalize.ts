// 模型输出的清洗：类型、名称、描述、重复项与定向名单。
// 这里只做纯数据规整，不读库、不写库。

import { canonicalKey } from '../../../../../db/lib/hash.mjs';
import type { AssetExtractionCandidate, AssetType } from '../../contract';

const TYPES: AssetType[] = ['character', 'prop', 'scene'];

export function normalizeType(value: unknown): AssetType | null {
  if (typeof value === 'string' && (TYPES as string[]).includes(value)) return value as AssetType;
  if (value === '角色') return 'character';
  if (value === '道具') return 'prop';
  if (value === '场景') return 'scene';
  return null;
}

/** 把模型输出的校验集中在一处：覆盖式提取先预览候选，再决定写入。 */
export function normalizeExtractionItems(payload: unknown): {
  candidates: AssetExtractionCandidate[];
  skipped: Array<{ name: string; reason: string }>;
} {
  const list = (payload as { assets?: unknown })?.assets;
  if (!Array.isArray(list)) throw new Error('模型返回里没有 assets 数组');

  const candidates: AssetExtractionCandidate[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const item = raw as Record<string, unknown>;
    const name = String(item?.name ?? '').trim();
    const description = String(item?.description ?? '').trim();
    const type = normalizeType(item?.type);
    const groupFlag = item?.isGroup ?? item?.group;

    if (!type) {
      skipped.push({ name: name || '未命名', reason: '类型不是 character / prop / scene' });
      continue;
    }
    if (!name || name.length > 40) {
      skipped.push({ name: name || '未命名', reason: '名称缺失或过长' });
      continue;
    }
    if (description.length < 8) {
      skipped.push({ name, reason: '描述太短，无法作为出图依据' });
      continue;
    }

    const key = canonicalKey(name);
    if (seen.has(`${type}:${key}`)) {
      skipped.push({ name, reason: '模型重复输出了同一个资产' });
      continue;
    }
    seen.add(`${type}:${key}`);

    candidates.push({
      name,
      type,
      description,
      isGroup: type === 'character' && (groupFlag === true || groupFlag === 'true' || groupFlag === 1),
      sourceQuote: typeof item?.sourceQuote === 'string' ? item.sourceQuote.slice(0, 200) : null,
      genPrompt: typeof item?.genPrompt === 'string' ? item.genPrompt.trim() : null,
    });
  }
  return { candidates, skipped };
}

/** 定向名单只收干净的名字：去空白、去重、限长，避免把界面上的脏数据带进提示词。 */
export function normalizeExtractionTargets(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    if (!name || name.length > 30) continue;
    const key = canonicalKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 100) break;
  }
  return out;
}
