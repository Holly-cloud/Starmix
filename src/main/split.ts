// 「镜」的自动拆分：切块 → 逐块调模型 → 归一化。
//
// 三处刻意的取舍：
// 1. 切块在本地做，不花 token。切完的边界先给人看，再决定要不要生成。
// 2. 一次只拆一段。段与段靠 carryOut 串起来，某一段失败不影响其他段，
//    重试也只重花那一段的钱。
// 3. 模型给的镜长一律过一遍 fitDurations。它能修就静默修，修不了就把这段标成
//    「问题段」——不猜、不凑数，让重试或手改来兜底。

import type { SplitPlan, SplitSegmentDraft, SplitSegmentInput, SplitShotDraft } from '../shared/contract';
import { isDialogueMode, isPerformanceMode, pickModeSections } from '../shared/modes.mjs';
import {
  CAMERA_MAX,
  composeSplitSystem,
  expectedShots,
  fitDurations,
  mergeMissing,
  normalizeCast,
  parseScreenplay,
  recommendSegments,
  splitScreenplay,
  splitScript,
  TARGETS,
  toMillis,
} from '../shared/split.mjs';
import { hashText } from '../../db/lib/hash.mjs';
import { runChecks } from '../shared/checks.mjs';
import type { CheckRule } from '../shared/checks.mjs';
import { getDatabase } from './db';
import { chatJson } from './llm';
import { pickSet, segmentSetsOf } from './shots';
import { renderPrompt, skillForTask } from './skills';

const TYPE_LABEL: Record<string, string> = { character: '角色', prop: '道具', scene: '场景' };

/** 景别白名单：模型偶尔会写「超远视角」这类镜头语言，不算错，但不该当景别用 */
const SHOT_SIZES = ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'];
const MAX_ASSETS = 40;
const MAX_SCRIPT_CHARS = 4000;
/** 准备页那栏手写提示词的硬上限：再长会把分镜规则挤出模型的注意力 */
const MAX_EXTRA_PROMPT = 2000;
const SEGMENT_TIMEOUT = 120_000;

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
  if (!TARGETS.includes(durationTarget)) throw new Error('段长只能是 15 / 20 / 30 秒');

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

/**
 * 资产清单有两份用途：拼进提示词给人看，以及当作 cast 的白名单。
 * 白名单必须是**真实存在的名字**，所以两份都从同一次查询来，不会出现
 * 「提示词里写了、白名单里没有」的错位。
 */
function describeAssets(projectId: string): { text: string; names: string[] } {
  const rows = getDatabase()
    .prepare(
      `SELECT a.name, a.asset_type, COALESCE(v.description, a.description) AS description
         FROM assets a
         LEFT JOIN asset_versions v ON v.id = a.active_version_id
        WHERE a.project_id = ?
        ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, a.name
        LIMIT ${MAX_ASSETS}`,
    )
    .all(projectId) as Array<{ name: string; asset_type: string; description: string }>;

  if (rows.length === 0) {
    return { text: '（项目里还没有资产，按剧本里的人名与地点写即可）', names: [] };
  }
  return {
    text: rows
      .map((row) => `- ${row.name}（${TYPE_LABEL[row.asset_type] ?? '资产'}）：${clip(row.description, 70) ?? ''}`)
      .join('\n'),
    names: rows.map((row) => row.name),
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
    return {
      durationMs: ms ?? 3000,
      shotSize: clip(item.shotSize ?? item.size ?? item.shot_size, 30),
      camera: clip(item.camera ?? item.cameraMove, CAMERA_MAX),
      action: clip(item.action ?? item.description, 600) ?? '',
      dialogue: clip(item.dialogue, 500),
      sfx: clip(item.sfx ?? item.sound, 300),
      cast: picked.cast,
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
  options: { signal?: AbortSignal } = {},
): Promise<SplitSegmentDraft> {
  const seq = Number(input.seq);
  const target = Number(input.durationTarget);
  const text = String(input.text ?? '').trim();
  const performanceMode = input.performanceMode ?? 'normal';
  const dialogueMode = input.dialogueMode ?? 'locked';
  const combat = Boolean(input.combat);
  const extraPrompt = String(input.extraPrompt ?? '').trim();

  if (!TARGETS.includes(target)) throw new Error('段长只能是 15 / 20 / 30 秒');
  if (!Number.isInteger(seq) || seq < 1) throw new Error('段号不合法');
  if (!text) throw new Error('这一段没有剧本内容');
  if (Array.from(text).length > MAX_SCRIPT_CHARS) throw new Error('单段剧本太长了，先缩小段长再试');
  if (!isPerformanceMode(performanceMode)) throw new Error('表演模式不合法');
  if (!isDialogueMode(dialogueMode)) throw new Error('台词模式不合法');
  if (Array.from(extraPrompt).length > MAX_EXTRA_PROMPT) {
    throw new Error(`系统提示词最多 ${MAX_EXTRA_PROMPT} 字`);
  }

  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, project_id, aspect_ratio FROM episodes WHERE id = ?')
    .get(input.episodeId) as { id: string; project_id: string; aspect_ratio: string } | undefined;
  if (!episode) throw new Error('这一集不存在');

  // 技能自带提示词、段落库与系统指令；槽位里装的是哪套，这里拿到的就是哪套
  const skill = skillForTask('shot-split');
  const template = { text: skill.prompt };
  const modeTemplate = { text: skill.sections ?? '' };
  const keys = [`performance-${performanceMode}`, `dialogue-${dialogueMode}`];
  if (combat) keys.push('combat-on');

  let sections: Record<string, string>;
  try {
    sections = pickModeSections(modeTemplate.text, keys);
  } catch (cause) {
    // 用户改坏了模式文件：说清是哪个文件缺哪一段，不要发出一份没有规则的提示词
    throw new Error(`技能 ${skill.manifest.id} 的段落库 ${cause instanceof Error ? cause.message : String(cause)}`);
  }

  const assets = describeAssets(episode.project_id);
  const user = renderPrompt(template.text, {
    target,
    targetMs: target * 1000,
    shots: expectedShots(target),
    seq,
    aspect: episode.aspect_ratio,
    carryIn: clip(input.carryIn, 400) ?? '（这是第 1 段，没有上一段）',
    assets: assets.text,
    script: text,
    dialogueRule: sections[`dialogue-${dialogueMode}`],
    performanceRule: sections[`performance-${performanceMode}`],
    combatRule: combat ? sections['combat-on'] : '',
  });

  const payload = await chatJson(
    {
      task: 'shot-split',
      // 手写提示词在最前面，后面才是身份与输出格式；没有手写时与原样一致
      system: composeSplitSystem(skill.system.trim() || '你是短剧分镜师。只输出 JSON 对象，不要解释。', extraPrompt),
      user,
      timeoutMs: SEGMENT_TIMEOUT,
    },
    { signal: options.signal },
  );

  return normalizeSegment(payload, {
    seq,
    text,
    target,
    // 技能版本覆盖提示词+段落库+系统指令；手写提示词只记指纹，不存原文
    promptVersion: extraPrompt
      ? `${skill.version}+custom@${hashText(extraPrompt).slice(-8)}`
      : skill.version,
    performanceMode,
    dialogueMode,
    combat,
    assetNames: assets.names,
    // 检查器跟着技能走：标准版只查字段，武戏版还会查代词、方位、禁用说法
    checks: (skill.checks as CheckRule[] | null) ?? null,
  });
}
