// 剧本稿解析：场景/台词行/统计。属 script 域；拆镜域经由此取用台词与场景结构。
// 不依赖 electron 与数据库。

export const SHOT_LINE_BUDGET = 16;

export const ACTION_WEIGHT = 0.4;

const SCENE_HEAD = /^【\s*场景\s*(\d+)\s*】/;
const ACTION_HEAD = /^[△▲]/;
const MARK_TAIL = /\s*※\s*(切分|改写|新增)\s*$/;

const NON_SPEAKER = new Set([
  '人物', '地点', '时间', '场景', '场次', '镜头', '字幕', '画外音', '旁白', '音效', '备注', '环境声',
]);

export function spokenChars(text) {
  return Array.from(String(text ?? '')).filter((character) => /[\p{L}\p{N}]/u.test(character)).length;
}

export function isSpeaker(prefix) {
  const clean = String(prefix ?? '')
    .replace(/\*\*/g, '')
    .trim();
  if (!clean || clean.length > 30) return false;
  if (NON_SPEAKER.has(clean)) return false;
  const noMode = clean.replace(/(?:OS|VO)$/i, '').trim();
  const noState = noMode.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  if (!noState || NON_SPEAKER.has(noState)) return false;
  if (/^(?:第?\d+[集场镜]|内|外|日|夜)/.test(noState)) return false;
  return /^[\p{L}\p{N}·・\-—_、,，&+\s]{1,26}$/u.test(noState);
}

export function parseDialogueLine(line) {
  const raw = String(line ?? '').trim();
  if (!raw || ACTION_HEAD.test(raw) || SCENE_HEAD.test(raw)) return null;
  const colon = raw.search(/[：:]/);
  if (colon <= 0) return null;
  const prefix = raw.slice(0, colon);
  if (!isSpeaker(prefix)) return null;
  const body = raw.slice(colon + 1).trim();
  if (!body) return null;

  const markMatch = body.match(MARK_TAIL);
  // ※切分 已停用（长台词改为改写）；旧稿里出现的仍然认，按改写计，不把历史稿读错
  const mark = markMatch
    ? { 切分: 'rewritten', 改写: 'rewritten', 新增: 'added' }[markMatch[1]]
    : 'kept';
  const text = markMatch ? body.slice(0, markMatch.index).trim() : body;
  return { speaker: prefix.trim(), text, mark, chars: spokenChars(text) };
}

export function parseScreenplay(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const scenes = [];
  const marks = { kept: 0, rewritten: 0, added: 0 };
  let current = null;
  let dialogueChars = 0;
  let actionChars = 0;
  let dialogueLines = 0;
  let longestLineChars = 0;
  let longLines = 0;

  const ensureScene = () => {
    if (!current) {
      current = { index: 1, title: '开场', lines: [], dialogueChars: 0, actionChars: 0, load: 0 };
      scenes.push(current);
    }
    return current;
  };

  for (const rawLine of source.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const scene = trimmed.match(SCENE_HEAD);
    if (scene) {
      current = {
        index: Number(scene[1]),
        title: trimmed.slice(scene[0].length).replace(/^[\s｜|·:：-]+/, '').trim() || `场景${scene[1]}`,
        lines: [],
        dialogueChars: 0,
        actionChars: 0,
        load: 0,
      };
      scenes.push(current);
      continue;
    }

    const target = ensureScene();
    target.lines.push(trimmed);

    const dialogue = parseDialogueLine(trimmed);
    if (dialogue) {
      target.dialogueChars += dialogue.chars;
      dialogueChars += dialogue.chars;
      dialogueLines += 1;
      marks[dialogue.mark] += 1;
      longestLineChars = Math.max(longestLineChars, dialogue.chars);
      if (dialogue.chars > SHOT_LINE_BUDGET) longLines += 1;
    } else {
      const body = ACTION_HEAD.test(trimmed) ? trimmed.replace(ACTION_HEAD, '') : trimmed;
      const chars = spokenChars(body);
      target.actionChars += chars;
      actionChars += chars;
    }
  }

  for (const scene of scenes) scene.load = scene.dialogueChars + scene.actionChars * ACTION_WEIGHT;

  const usable = scenes.filter((scene) => scene.lines.length > 0);
  const total = dialogueChars + actionChars;
  return {
    scenes: usable,
    stats: {
      scenes: usable.length,
      dialogueLines,
      dialogueChars,
      actionChars,
      dialogueRatio: total === 0 ? 0 : dialogueChars / total,
      avgLineChars: dialogueLines === 0 ? 0 : Math.round((dialogueChars / dialogueLines) * 10) / 10,
      longestLineChars,
      longLines,
      marks,
    },
  };
}
