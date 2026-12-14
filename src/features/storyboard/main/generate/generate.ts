// 按冻结的剧情规划生成镜头并归一化输出。
//
// 三处刻意的取舍：
// 1. 段落来自场景与完整事件规划，生成只消费任务快照。
// 2. 一次只拆一段。段与段使用已确认规划中的起止状态，某一段失败不影响其他段，
//    重试也只重花那一段的钱。
// 3. 模型给的镜长一律过一遍 fitDurations。它能修就静默修，修不了就把这段标成
//    「问题段」——不猜、不凑数，让重试或手改来兜底。

import type { SplitSegmentDraft, SplitSegmentInput, SplitShotDraft } from '../../../../platform/contract';
import { selectedPriorContext } from '../source/prior-context-read.mjs';
import { isDialogueMode, isPerformanceMode, pickModeSections } from '../plan/modes.mjs';
import {
  CAMERA_MAX,
  SHOT_LIGHTING_MAX,
  SHOT_MOOD_MAX,
  composeSplitSystem,
  expectedShots,
  fitDurations,
  isDraftWritable,
  mergeMissing,
  normalizeCast,
  toMillis,
} from './split.mjs';
import { SPLIT_GROUNDING_RULES } from './split-grounding.mjs';
import { validatePlannedDraft } from '../check/validate.mjs';
import { assertSnapshotCurrent, loadSplitSnapshot } from '../store/split-snapshots';
import { runChecks } from '../check/validate.mjs';
import type { CheckRule } from '../check/validate.mjs';
import { chatJson } from '../../../../platform/render/llm';
import type { LlmUsage } from '../../../../platform/render/llm';
import { renderPrompt } from '../../../../platform/render/skills';

const TYPE_LABEL: Record<string, string> = { character: '角色', prop: '道具', scene: '场景' };

/** 景别白名单：模型偶尔会写「超远视角」这类镜头语言，不算错，但不该当景别用 */
const SHOT_SIZES = ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'];
const MAX_SCRIPT_CHARS = 4000;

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
  options: { signal?: AbortSignal; onUsage?: (usage: LlmUsage) => void; onAttempt?: (attempt: number) => void } = {},
): Promise<SplitSegmentDraft> {
  if (!input.snapshotId) throw new Error('这份旧任务没有固定的剧情依据，请先重新分析剧情');
  const snapshot = loadSplitSnapshot(input.snapshotId, true);
  if (snapshot.episodeId !== input.episodeId) throw new Error('剧情规划不属于这一集');
  assertSnapshotCurrent(snapshot);
  const seq = Number(input.seq);
  const block = snapshot.blocks.find((item) => item.index === seq);
  const facts = snapshot.facts.blocks.find((item) => item.index === seq);
  if (!block || !facts || !block.sourceSpanIds) throw new Error('这一段不在已确认的剧情规划中');
  const sourceSpanIds = block.sourceSpanIds;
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
  const extensionText = snapshot.extensions.text?.trim() ?? '';
  const extensionRule = extensionText
    ? '【本次选中的专项资料】\n以下只取适用于本段的写法；输出仍严格遵守 JSON 字段契约与硬指标，冲突时以硬指标与 JSON 契约为准。\n\n' + extensionText
    : '';
  const system = composeSplitSystem([skill.system.trim() || '你是短剧分镜师。只输出 JSON。', extensionRule, SPLIT_GROUNDING_RULES, provenanceRule].filter(Boolean).join('\n\n'), extraPrompt);
  const generate = async (repair?: string): Promise<SplitSegmentDraft> => {
    const payload = await chatJson({ task: 'shot-split',
      system,
      user: repair ? user + '\n\n' + repair : user,
      timeoutMs: snapshot.llm.timeoutMs,
    }, { signal: options.signal, target: snapshot.llm,
      monitor: { label: '分镜生成', detail: `第 ${snapshot.episodeSeq} 集 · 第 ${seq} 段 · ${target} 秒`, key: `split:${snapshot.id}:${seq}` },
      onUsage: options.onUsage,
      onProgress: () => {} });
    assertSnapshotCurrent(snapshot);
    const draft = normalizeSegment(payload, {
      seq, text, target,
      promptVersion: skill.version
        + (snapshot.extensions.genre || snapshot.extensions.modules.length
          ? '+ext@' + [snapshot.extensions.genre, ...snapshot.extensions.modules].filter(Boolean).join(',')
          : '')
        + '+plan@' + snapshot.planHash?.slice(-8),
      performanceMode, dialogueMode, combat, assetNames, checks: (skill.checks as CheckRule[] | null) ?? null,
    });
    draft.snapshotId = snapshot.id;
    draft.sourceIndex = seq;
    draft.carryIn = facts.openingState;
    draft.carryOut = facts.closingState;
    draft.missing = mergeMissing(draft.missing, entities.filter((entity) => !entity.assetId).map((entity) => entity.name));
    const errors = validatePlannedDraft(draft, facts, { ...block, sourceSpanIds }, snapshot.facts, snapshot.assets);
    for (const error of errors) draft.issues.push({ rule: 'story-provenance', level: 'must', message: error, shotSeq: null });
    if (!draft.problem) draft.problem = draft.issues.find((issue) => issue.level === 'must')?.message ?? null;
    // 与实际落库的资产绑定保持一致，不能让模型漏填 cast 导致保存后立即失效。
    for (const shot of draft.shots) {
      const assetIds = new Set(entities.filter(entity => shot.entityIds?.includes(entity.id)).map(entity => entity.assetId));
      shot.cast = snapshot.assets.filter(asset => assetIds.has(asset.id) && asset.versionId && asset.versionHash).map(asset => asset.name);
    }
    return draft;
  };

  // 模型已经给出结果却没过校验时，带着原因自动修正一次；网络、鉴权和解析失败不在这里重试，避免重复扣费。
  options.onAttempt?.(1);
  const first = await generate();
  if (isDraftWritable(first)) return first;
  const must = first.issues.filter((issue) => issue.level === 'must').map((issue) => issue.message);
  if (first.problem && !must.includes(first.problem)) must.push(first.problem);
  if (!must.length) return first;
  options.onAttempt?.(2);
  return generate([
    '【上一次输出未通过校验】',
    ...must.slice(0, 8).map((message) => `- ${message}`),
    '请只修正以上问题，其余已正确的内容保持不变，重新输出完整 JSON；不要解释。',
  ].join('\n'));
}
