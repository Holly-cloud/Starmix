// 「镜」的自动拆分：切块 → 逐块调模型 → 归一化。
//
// 三处刻意的取舍：
// 1. 切块在本地做，不花 token。切完的边界先给人看，再决定要不要生成。
// 2. 一次只拆一段。段与段使用已确认规划中的起止状态，某一段失败不影响其他段，
//    重试也只重花那一段的钱。
// 3. 模型给的镜长一律过一遍 fitDurations。它能修就静默修，修不了就把这段标成
//    「问题段」——不猜、不凑数，让重试或手改来兜底。

import type { SplitPlan, SplitSegmentDraft, SplitSegmentInput, SplitShotDraft } from '../../../platform/contract';
import { selectedPriorContext } from './prior-context-read.mjs';
import { isDialogueMode, isPerformanceMode, pickModeSections } from './modes.mjs';
import { parseScreenplay } from '../../script/main/screenplay-parse.mjs';
import {
  CAMERA_MAX,
  SHOT_LIGHTING_MAX,
  SHOT_MOOD_MAX,
  composeSplitSystem,
  expectedShots,
  fitDurations,
  mergeMissing,
  normalizeCast,
  recommendSegments,
  splitScreenplay,
  splitScript,
  TARGETS,
  toMillis,
} from './split.mjs';
import { SPLIT_GROUNDING_RULES } from './split-grounding.mjs';
import { validatePlannedDraft } from './validate.mjs';
import { assertSnapshotCurrent, loadSplitSnapshot } from './split-snapshots';
import { runChecks } from './validate.mjs';
import type { CheckRule } from './validate.mjs';
import { getDatabase } from '../../../platform/core/db';
import { chatJson } from '../../../platform/render/llm';
import type { LlmUsage } from '../../../platform/render/llm';
import { pickSet, segmentSetsOf } from '../../canvas/main/shots';
import { renderPrompt } from '../../../platform/render/skills';

const TYPE_LABEL: Record<string, string> = { character: '角色', prop: '道具', scene: '场景' };

/** 景别白名单：模型偶尔会写「超远视角」这类镜头语言，不算错，但不该当景别用 */
const SHOT_SIZES = ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'];
const MAX_SCRIPT_CHARS = 4000;
/** 准备页那栏手写提示词的硬上限：再长会把分镜规则挤出模型的注意力 */

function clip(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return Array.from(text).slice(0, max).join('');
}

function fallbackTitle(text: string): string {
  const first = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !/^第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇]/.test(line));
  const cleaned = (first ?? text).replace(/^[「『"“]/, '');
  return Array.from(cleaned).slice(0, 16).join('') || '未命名段落';
}

export function prepareSplit(
  episodeId: string,
  durationTarget: number,
  segmentCount: number | null = null,
): SplitPlan {
  if (!TARGETS.includes(durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');

  const db = getDatabase();
  const episode = db
    .prepare(
      `SELECT id, seq, title, script_text, screenplay_text, screenplay_hash,
              screenplay_source_hash, screenplay_prompt_version, screenplay_updated_at
         FROM episodes WHERE id = ?`,
    )
    .get(episodeId) as
    | {
        id: string;
        seq: number;
        title: string;
        script_text: string;
        screenplay_text: string;
        screenplay_hash: string | null;
        screenplay_source_hash: string | null;
        screenplay_prompt_version: string | null;
        screenplay_updated_at: number | null;
      }
    | undefined;
  if (!episode) throw new Error('这一集不存在');

  // 有剧本稿就拆剧本稿：台词才数得出来，段数才有依据（COCO-20）
  const screenplayText = episode.screenplay_text.trim();
  const source = screenplayText ? 'screenplay' : 'novel';
  const text = screenplayText || episode.script_text;
  if (!text.trim()) throw new Error('这一集还没有剧本，先导入或编写剧本');

  const wanted = Number.isInteger(segmentCount) && (segmentCount as number) >= 1 ? (segmentCount as number) : null;

  // 「推荐段数」先算出来，再拿它当默认值去切。
  // 不能切成默认值后另算一个推荐值——那样界面会出现「推荐 6 段、实际 5 段」，
  // 用户还得点一次「用推荐值」，等于默认值没生效。
  const novelPlan = splitScript(episode.script_text, durationTarget);
  const capacityCount =
    source === 'screenplay'
      ? recommendSegments(parseScreenplay(text).stats.dialogueChars, durationTarget)
      : Math.max(1, Math.round(novelPlan.totalMs / (durationTarget * 1000)));
  const count = wanted ?? capacityCount;

  const screenplayPlan =
    source === 'screenplay' ? splitScreenplay(text, durationTarget, count) : null;
  const plan = screenplayPlan ?? splitScript(text, durationTarget, count);

  if (plan.blocks.length === 0) throw new Error('剧本里没有可以拆的正文');

  const stats = screenplayPlan ? screenplayPlan.stats : null;

  // 计数器：段数只数「当前打开那一套」——覆盖删的就是它；套数与视频数按整档给
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM segments s
                 JOIN segment_sets st ON st.id = s.set_id
                WHERE st.episode_id = ? AND st.duration_target = ? AND st.is_active = 1) AS segments,
              (SELECT COUNT(*) FROM segment_sets
                WHERE episode_id = ? AND duration_target = ?) AS sets,
              (SELECT COUNT(*) FROM outputs o
                 JOIN segments s ON s.id = o.segment_id
                 JOIN segment_sets st ON st.id = s.set_id
                WHERE st.episode_id = ? AND st.duration_target = ? AND o.kind = 'video') AS videos`,
    )
    .get(episodeId, durationTarget, episodeId, durationTarget, episodeId, durationTarget) as {
    segments: number;
    sets: number;
    videos: number;
  };

  const activeSet = pickSet(null, segmentSetsOf(episodeId, durationTarget));

  return {
    episodeId: episode.id,
    episodeSeq: episode.seq,
    episodeTitle: episode.title,
    durationTarget,
    expectedShots: expectedShots(durationTarget),
    source,
    screenplay: stats,
    scriptChars: plan.chars,
    estimateMs: plan.totalMs,
    recommendedSegments: wanted ? capacityCount : plan.blocks.length,
    segmentCount: plan.blocks.length,
    blocks: plan.blocks,
    existingSegments: counts.segments,
    existingVideos: counts.videos,
    existingSets: counts.sets,
    activeSetId: activeSet?.id ?? null,
    activeSetLabel: activeSet?.label ?? null,
  };
}

/** 段级武戏设定的中文标签：模型给对象时按这个顺序拼成人话 */
const BIBLE_LABEL: Record<string, string> = {
  scene: '场景',
  energy: '能量锁定',
  skills: '技能',
  crowd: '群体结构',
  facing: '朝向',
  global: '全局',
};

/**
 * 段级音轨（H3 版产出）。
 *
 * 它是一段连续的话，不是清单：换行在提示词里会被当成两个字段。
 * 压成一行；N/A 要原样留着——那是「明确没有配乐」，跟「没写」不是一回事。
 */
function normalizeTrack(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, limit) : null;
}

/**
 * 段级武戏设定（COCO-39）。
 * 模型可能给一段散文，也可能按字段给对象；两种都收，统一成一段文字。
 * 上限 4000 字：这不是正文，写成长篇说明反而会盖过镜头本身。
 */
function normalizeBible(value: unknown): string | null {
  const LIMIT = 4000;
  if (typeof value === 'string') {
    const text = value.trim();
    return text ? text.slice(0, LIMIT) : null;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const lines: string[] = [];
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const label = BIBLE_LABEL[key] ?? key;
      if (typeof raw === 'string' && raw.trim()) {
        lines.push(`${label}：${raw.trim()}`);
      } else if (Array.isArray(raw)) {
        const items = raw.map((item) => String(item ?? '').trim()).filter(Boolean);
        if (items.length) lines.push(`${label}：${items.join('；')}`);
      }
    }
    const text = lines.join('\n').trim();
    return text ? text.slice(0, LIMIT) : null;
  }
  return null;
}

/** 把模型返回的一段整理成可以入库的形状；修不动的部分留给 problem */
function normalizeSegment(
  payload: unknown,
  ctx: {
    seq: number;
    text: string;
    target: number;
    promptVersion: string;
    performanceMode: SplitSegmentDraft['performanceMode'];
    dialogueMode: SplitSegmentDraft['dialogueMode'];
    combat: boolean;
    /** 资产库里的真实名字，cast 的白名单 */
    assetNames: string[];
    /** 这个技能声明的检查器；标准版只有字段检查，武戏版还有文本检查 */
    checks: CheckRule[] | null;
  },
): SplitSegmentDraft {
  const data = (payload ?? {}) as Record<string, unknown>;
  const expected = expectedShots(ctx.target);
  const base: SplitSegmentDraft = {
    seq: ctx.seq,
    title: clip(data.title, 40) ?? fallbackTitle(ctx.text),
    carryIn: clip(data.carryIn, 400),
    carryOut: clip(data.carryOut, 400),
    durationTarget: ctx.target,
    performanceMode: ctx.performanceMode,
    dialogueMode: ctx.dialogueMode,
    combat: ctx.combat,
    expectedShots: expected,
    totalMs: 0,
    repaired: false,
    problem: null,
    promptVersion: ctx.promptVersion,
    missing: [],
    combatBible: null,
    // 只有 H3 版技能给这两段；其他技能这里拿不到东西，留 null
    soundscape: normalizeTrack(data.soundscape ?? data.overallSoundscape, 1200),
    music: normalizeTrack(data.music ?? data.nonDiegeticMusic, 800),
    issues: [],
    shots: [],
  };

  /**
   * 每条返回路径都从这里出去：问题要在「有 problem 的段落」上也跑，
   * 否则一段镜数不对，连带把「他」「一线」这些线索一起丢了。
   */
  const finish = (draft: SplitSegmentDraft): SplitSegmentDraft => {
    const issues = runChecks(
      ctx.checks,
      {
        title: draft.title,
        shots: draft.shots.map((shot, index) => ({
          seq: index + 1,
          durationMs: shot.durationMs,
          shotSize: shot.shotSize,
          camera: shot.camera,
          lighting: shot.lighting,
          mood: shot.mood,
          action: shot.action,
          dialogue: shot.dialogue,
          sfx: shot.sfx,
          cast: shot.cast,
        })),
      },
      { expectedShots: expected, targetMs: ctx.target * 1000, assetNames: ctx.assetNames, shotSizes: SHOT_SIZES },
    );
    return { ...draft, issues };
  };

  if (!Array.isArray(data.shots)) return finish({ ...base, problem: '模型返回里没有 shots 数组' });

  // 白名单拦下来的名字（「男主」「林深老师」）也属于缺失资产，一并提示补建
  const unknown: string[] = [];
  const shots: SplitShotDraft[] = (data.shots as unknown[]).slice(0, 30).map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const ms = toMillis(item.durationMs ?? item.duration ?? item.ms);
    const picked = normalizeCast(item.cast ?? item.assets, ctx.assetNames);
    unknown.push(...picked.unknown);
    // 每镜点名保留下来：检查层命中别名后，能准确绑回这一镜，而不是整段乱绑。
    // 只收「资产库当时没有的名字」，已能绑定的交给 entityIds，避免重复。
    const wanted = [...new Set(picked.unknown)];
    return {
      sceneId: typeof item.sceneId === 'string' ? item.sceneId : undefined,
      ...(item.beatIds === undefined ? {} : { beatIds: Array.isArray(item.beatIds) ? item.beatIds.filter((id): id is string => typeof id === 'string') : [] }),
      entityIds: Array.isArray(item.entityIds) ? item.entityIds.filter((id): id is string => typeof id === 'string') : [],
      sourceSpanIds: Array.isArray(item.sourceSpanIds) ? item.sourceSpanIds.filter((id): id is string => typeof id === 'string') : [],
      durationMs: ms ?? 3000,
      shotSize: clip(item.shotSize ?? item.size ?? item.shot_size, 30),
      camera: clip(item.camera ?? item.cameraMove, CAMERA_MAX),
      lighting: clip(item.lighting ?? item.light, SHOT_LIGHTING_MAX),
      mood: clip(item.mood ?? item.emotion, SHOT_MOOD_MAX),
      action: clip(item.action ?? item.description, 600) ?? '',
      dialogue: clip(item.dialogue, 500),
      sfx: clip(item.sfx ?? item.sound, 300),
      cast: picked.cast,
      ...(wanted.length ? { wanted } : {}),
    };
  });

  if (shots.length !== expected) {
    return finish({
      ...base,
      shots,
      totalMs: shots.reduce((sum, shot) => sum + shot.durationMs, 0),
      problem: `模型给了 ${shots.length} 镜，这一段应为 ${expected} 镜`,
    });
  }

  const empty = shots.findIndex((shot) => !shot.action);
  if (empty >= 0) {
    return finish({
      ...base,
      shots,
      totalMs: shots.reduce((sum, shot) => sum + shot.durationMs, 0),
      problem: `第 ${empty + 1} 镜没有写画面内容`,
    });
  }

  const fitted = fitDurations(
    shots.map((shot) => shot.durationMs),
    ctx.target,
  );
  if (!fitted) {
    return finish({
      ...base,
      shots,
      totalMs: shots.reduce((sum, shot) => sum + shot.durationMs, 0),
      problem: '镜头时长无法调整到段长',
    });
  }

  const repaired = fitted.some((ms, index) => ms !== shots[index].durationMs);
  shots.forEach((shot, index) => {
    shot.durationMs = fitted[index];
  });

  const missing = mergeMissing(data.missing ?? data.missingAssets, unknown);

  return finish({
    ...base,
    shots,
    totalMs: fitted.reduce((sum, ms) => sum + ms, 0),
    repaired,
    missing,
    combatBible: normalizeBible(data.combatBible ?? data.bible),
  });
}

export async function splitSegment(
  input: SplitSegmentInput,
  options: { signal?: AbortSignal; onUsage?: (usage: LlmUsage) => void } = {},
): Promise<SplitSegmentDraft> {
  if (!input.snapshotId) throw new Error('这份旧任务没有固定的剧情依据，请先重新分析剧情');
  const snapshot = loadSplitSnapshot(input.snapshotId, true);
  if (snapshot.episodeId !== input.episodeId) throw new Error('剧情规划不属于这一集');
  assertSnapshotCurrent(snapshot);
  const seq = Number(input.seq);
  const block = snapshot.blocks.find((item) => item.index === seq);
  const facts = snapshot.facts.blocks.find((item) => item.index === seq);
  if (!block || !facts || !block.sourceSpanIds) throw new Error('这一段不在已确认的剧情规划中');
  const { durationTarget: target, performanceMode, dialogueMode, combat, extraPrompt, skill } = snapshot;
  const text = block.text;
  if (Array.from(text).length > MAX_SCRIPT_CHARS) throw new Error('单段剧本太长，请调整分段后重新分析');
  if (!isPerformanceMode(performanceMode) || !isDialogueMode(dialogueMode)) throw new Error('规划中的模式不合法');
  const keys = [`performance-${performanceMode}`, `dialogue-${dialogueMode}`];
  if (combat) keys.push('combat-on');
  const sections = pickModeSections(skill.sections ?? '', keys);
  const entities = snapshot.facts.entities.filter((entity) => facts.entityIds.includes(entity.id));
  const assetIds = new Set(entities.map((entity) => entity.assetId).filter(Boolean));
  const assets = snapshot.assets.filter((asset) => assetIds.has(asset.id));
  const assetNames = assets.map((asset) => asset.name);
  const context = {
    priorContext: selectedPriorContext(snapshot.priorContext, snapshot.facts, facts),
    scenes: snapshot.facts.scenes.filter((scene) => facts.sceneIds.includes(scene.id)).map((scene) => ({ ...scene, entityId: scene.location ? scene.entityId : undefined })),
    entities: entities.map((entity) => ({ ...entity, asset: assets.find((asset) => asset.id === entity.assetId) ?? null })),
    beats: snapshot.facts.beats?.filter(beat => facts.beatIds?.includes(beat.id)),
    events: facts.events, openingState: facts.openingState, closingState: facts.closingState,
    source: snapshot.spans.filter((span) => block.sourceSpanIds!.includes(span.id)),
  };
  const provenanceRule = [
    '【已经由用户确认的剧情规划】以下规划的场景与实体身份是本段约束，不能用其他场景或角色替代。',
    '每镜必须额外输出 sceneId、entityIds、sourceSpanIds。sceneId 取本段 scenes 的 ID；entityIds 只取本段实际出场实体的 ID；sourceSpanIds 必须来自本段 source。每个原文片段、规划场景和出场实体至少有一镜承载；转场按 scenes 及本段 sceneIds 顺序；每镜的 entityIds 包括当前场景的 entityId。',
    ...(facts.beatIds ? ['每镜额外输出beatIds，仅取本段beats的ID；每个已确认事件至少有一镜承载，事件sceneId须与镜头相同，原文依据须与该事件相交。事件类型为inner/memory/background时不能误作当前现实动作。'] : []),
    '动作中使用故事实体的原文名字；cast 只写该镜实体已绑定的 asset.name，未绑定时不填。实体缺少资产仍需按原文出场。',
    '本段地点为 null 时不补具体地名；回忆、比喻、内心活动不得变成新的现实地点或事件。',
    'openingState 与 closingState 是本段有依据的承接。priorContext只证明已确认继承的地点/时间，不得把前集事件搬入本段，也不能用前文覆盖本集明确事实；不要继承其他生成结果。',
  ].join('\n');
  const user = '【已确认的本段事实和原文依据】\n' + JSON.stringify(context) + '\n\n' + renderPrompt(skill.prompt, {
    target, targetMs: target * 1000, shots: expectedShots(target), seq, aspect: snapshot.aspect,
    carryIn: facts.openingState ?? '（起始状态以本段原文为准）',
    assets: assets.length ? assets.map((asset) => `- ${asset.name}（${TYPE_LABEL[asset.type]}）：${asset.description.slice(0, 200)}`).join('\n') : '（本段尚未绑定资产，按原文出场，缺失项写入 missing）',
    script: text, dialogueRule: sections[`dialogue-${dialogueMode}`], performanceRule: sections[`performance-${performanceMode}`], combatRule: combat ? sections['combat-on'] : '',
  });
  const payload = await chatJson({ task: 'shot-split',
    system: composeSplitSystem([skill.system.trim() || '你是短剧分镜师。只输出 JSON。', SPLIT_GROUNDING_RULES, provenanceRule].join('\n\n'), extraPrompt),
    user, timeoutMs: snapshot.llm.timeoutMs,
  }, { signal: options.signal, target: snapshot.llm,
    monitor: { label: '分镜生成', detail: `第 ${snapshot.episodeSeq} 集 · 第 ${seq} 段 · ${target} 秒`, key: `split:${snapshot.id}:${seq}` },
    onUsage: options.onUsage,
    onProgress: () => {} });
  assertSnapshotCurrent(snapshot);
  const draft = normalizeSegment(payload, {
    seq, text, target, promptVersion: skill.version + '+plan@' + snapshot.planHash?.slice(-8),
    performanceMode, dialogueMode, combat, assetNames, checks: (skill.checks as CheckRule[] | null) ?? null,
  });
  draft.snapshotId = snapshot.id;
  draft.sourceIndex = seq;
  draft.carryIn = facts.openingState;
  draft.carryOut = facts.closingState;
  draft.missing = mergeMissing(draft.missing, entities.filter((entity) => !entity.assetId).map((entity) => entity.name));
  const errors = validatePlannedDraft(draft, facts, { ...block, sourceSpanIds: block.sourceSpanIds }, snapshot.facts, snapshot.assets);
  for (const error of errors) draft.issues.push({ rule: 'story-provenance', level: 'must', message: error, shotSeq: null });
  if (!draft.problem) draft.problem = draft.issues.find((issue) => issue.level === 'must')?.message ?? null;
  // 与实际落库的资产绑定保持一致，不能让模型漏填 cast 导致保存后立即失效。
  for (const shot of draft.shots) {
    const assetIds = new Set(entities.filter(entity => shot.entityIds?.includes(entity.id)).map(entity => entity.assetId));
    shot.cast = snapshot.assets.filter(asset => assetIds.has(asset.id) && asset.versionId && asset.versionHash).map(asset => asset.name);
  }
  return draft;
}
