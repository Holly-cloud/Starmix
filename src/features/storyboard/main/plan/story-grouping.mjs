// 场景与事件优先的分段；只组合已有原文坐标，不让模型重写来源正文。
import { parseDialogueLine, spokenChars, DIALOGUE_CHARS_PER_SECOND } from '../generate/split.mjs';
import { validateStoryBeats } from '../check/validate.mjs';
export const STORY_GROUPING_VERSION = 'scene-beats-v1';
export const BEAT_KINDS = ['action', 'dialogue', 'inner', 'memory', 'background'];
const isHeading = text => /^【\s*场景\s*\d+\s*】/.test(text) || (text.length <= 80 && /^第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇](?:\s|$)/.test(text) && !/[。！？!?，,；;]/u.test(text));
const separator = /^(?:[-—–_*=]\s*){3,}$/;
const fail = message => { throw new Error('剧情分段：' + message); };
const unique = values => [...new Set(values)];
const meaningful = text => /[\p{L}\p{N}]/u.test(text);

/** 标点只提供候选边界；引号内对白和剧本台词行保持完整，最终由事件组合。 */
export function buildStorySources(source) {
  const spans = [], stack = [];
  const pairs = { '“': '”', '「': '」', '『': '』', '（': '）', '(': ')' };
  let pending = null;
  const add = (start, end, kind) => {
    if (start >= end || !source.slice(start, end).trim()) return;
    spans.push({ id: `${kind === 'heading' ? 'heading' : 'source'}_${spans.length + 1}`, start, end, text: source.slice(start, end), kind });
  };
  for (const match of source.matchAll(/[^\r\n]+/g)) {
    const text = match[0], left = match.index, right = left + text.length;
    if (!text.trim()) continue;
    if (!stack.length && separator.test(text.trim())) continue;
    if (!stack.length && isHeading(text.trim())) { add(left, right, 'heading'); continue; }
    if (!stack.length && parseDialogueLine(text)) { add(left, right, 'body'); continue; }
    let start = pending ?? left;
    for (let offset = 0; offset < text.length; offset++) {
      const c = text[offset];
      if (pairs[c]) stack.push(pairs[c]);
      else if (stack.at(-1) === c) stack.pop();
      else if (c === '"' && text[offset - 1] !== '\\') { if (stack.at(-1) === '"') stack.pop(); else stack.push('"'); }
      if (!stack.length && /[，,。！？!?；;]/u.test(c) && meaningful(source.slice(start, left + offset + 1))) {
        add(start, left + offset + 1, 'body'); start = left + offset + 1;
      }
    }
    if (!stack.length) { add(start, right, 'body'); pending = null; }
    else pending = start;
  }
  if (pending !== null) add(pending, source.length, 'body');
  if (!spans.some(span => span.kind === 'body' && meaningful(span.text))) fail('没有可分析的正文');
  if (spans.length > 1500) fail('原文片段过多，请先缩小分集范围');
  return spans;
}

export function normalizeStoryBeats(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 600) fail('缺少有效事件，或事件数超过600');
  return raw.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || typeof item.sceneId !== 'string' || !/^[\w-]{1,80}$/.test(item.sceneId) || !BEAT_KINDS.includes(item.kind) || typeof item.event !== 'string' || !item.event.trim() || item.event.length > 600) fail('事件身份、类型或摘要无效');
    for (const key of ['sourceSpanIds', 'entityIds']) if (!Array.isArray(item[key]) || item[key].some(id => typeof id !== 'string' || !id.trim()) || new Set(item[key]).size !== item[key].length) fail('事件的来源或出场对象无效/重复');
    const state = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : null;
    return { id: item.id, sceneId: item.sceneId, kind: item.kind, event: item.event.trim(), entityIds: [...item.entityIds], sourceSpanIds: [...item.sourceSpanIds], openingState: state(item.openingState), closingState: state(item.closingState) };
  });
}


function workload(beat, spans) {
  const text = beat.sourceSpanIds.map(id => spans.find(span => span.id === id)?.text ?? '').join('\n');
  const dialogue = text.split(/\r?\n/).map(line => parseDialogueLine(line)).filter(Boolean);
  const quoted = [...text.matchAll(/[“「『]([^”」』]+)[”」』]/gu)];
  const dialogueChars = dialogue.length ? dialogue.reduce((sum, line) => sum + line.chars, 0) : quoted.reduce((sum, match) => sum + spokenChars(match[1]), 0);
  const dialogueMs = Math.ceil(dialogueChars / DIALOGUE_CHARS_PER_SECOND * 1000);
  return { dialogueChars, estimateMs: Math.max(dialogueMs, beat.kind === 'action' ? 3000 : 2000) };
}

/**
 * 模型偶尔漏抄/重抄原文片段归属。这里做确定性修补而不是整单报废：
 * 重复的去掉、漏的正文并入相邻事件（标题归后一个事件）、事件按原文顺序重排。
 * 不捏造事件内容，覆盖保证不变；修了几处由调用方记进警告供人复核。
 */
export function repairBeatCoverage(plan, spans) {
  const beats = plan.beats;
  if (!Array.isArray(beats) || !beats.length) return 0;
  const order = new Map(spans.map((s, i) => [s.id, i]));
  const bodyIds = spans.filter((s) => s.kind === 'body').map((s) => s.id);
  const headingBetween = (a, b) => spans.slice(a + 1, b).some((s) => s.kind === 'heading');
  let fixed = 0;
  const seen = new Set();
  for (const beat of beats) {
    const kept = [];
    for (const id of beat.sourceSpanIds) {
      if (seen.has(id)) { fixed++; continue; }
      seen.add(id); kept.push(id);
    }
    beat.sourceSpanIds = kept;
  }
  plan.beats = beats.filter((b) => b.sourceSpanIds.length);
  for (const id of bodyIds.filter((x) => !seen.has(x))) {
    const idx = order.get(id);
    const list = plan.beats;
    if (!list.length) break;
    let prev = -1, next = -1, inside = -1;
    for (let i = 0; i < list.length; i++) {
      const first = order.get(list[i].sourceSpanIds[0]);
      const last = order.get(list[i].sourceSpanIds[list[i].sourceSpanIds.length - 1]);
      if (first <= idx && idx <= last) inside = i;
      if (last < idx) prev = i;
      if (first > idx && next < 0) next = i;
    }
    if (inside >= 0) {
      const arr = list[inside].sourceSpanIds;
      arr.push(id);
      arr.sort((a, b) => order.get(a) - order.get(b));
    } else if (prev >= 0 && !headingBetween(order.get(list[prev].sourceSpanIds.at(-1)), idx)) list[prev].sourceSpanIds.push(id);
    else if (next >= 0 && !headingBetween(idx, order.get(list[next].sourceSpanIds[0]))) list[next].sourceSpanIds.unshift(id);
    else if (prev >= 0) list[prev].sourceSpanIds.push(id);
    else if (next >= 0) list[next].sourceSpanIds.unshift(id);
    else continue;
    seen.add(id); fixed++;
  }
  const before = plan.beats.map((b) => b.id).join(',');
  plan.beats.sort((a, b) => order.get(a.sourceSpanIds[0]) - order.get(b.sourceSpanIds[0]));
  if (plan.beats.map((b) => b.id).join(',') !== before) fixed++;
  return fixed;
}

/**
 * 模型常把「离开后又回到同一地点」继续挂在原来的场景身份上。
 * 这里按每次返回派生新的连续场景 id：地点实体共用，只复制场景身份。
 * 引用不存在的场景不猜，仍交给 validateStoryBeats 报错。
 */
function repairSceneReturns(plan) {
  const beats = Array.isArray(plan.beats) ? plan.beats : [], scenes = Array.isArray(plan.scenes) ? plan.scenes : [];
  if (!beats.length || !scenes.length) return 0;
  const originals = new Map(scenes.map((scene) => [scene.id, scene]));
  const used = new Set(originals.keys()), derivedCount = new Map();
  const runs = [];
  for (const beat of beats) {
    const prior = runs.at(-1);
    if (prior && prior.sceneId === beat.sceneId) prior.beats.push(beat);
    else runs.push({ sceneId: beat.sceneId, beats: [beat] });
  }
  const seen = new Set();
  let splits = 0;
  for (const run of runs) {
    if (!seen.has(run.sceneId)) { seen.add(run.sceneId); continue; }
    const original = originals.get(run.sceneId);
    if (!original) continue;
    let next = (derivedCount.get(run.sceneId) ?? 1) + 1, id = `${run.sceneId}_r${next}`;
    while (used.has(id)) { next += 1; id = `${run.sceneId}_r${next}`; }
    derivedCount.set(run.sceneId, next);
    used.add(id);
    scenes.push({ ...original, id });
    for (const beat of run.beats) beat.sceneId = id;
    splits += 1;
  }
  return splits;
}

/** 同场相邻事件可以合并；从不切开事件，也不为了凑段数跨场景拼接。 */
export function regroupStory(source, spans, plan, { durationTarget, requestedCount = null }) {
  if (![8, 10, 12, 15, 20, 30].includes(durationTarget)) fail('段长只能是8/10/12/15/20/30秒');
  if (requestedCount !== null && (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 80)) fail('期望段数必须是1–80的整数');
  const repaired = repairBeatCoverage(plan, spans);
  const sceneReturns = repairSceneReturns(plan);
  const errors = validateStoryBeats(plan, spans); if (errors.length) fail(errors.join('；'));
  const beats = plan.beats, loads = beats.map(beat => workload(beat, spans));
  const load = group => group.reduce((n, index) => n + loads[index].estimateMs, 0);
  const groups = [];
  for (let index = 0; index < beats.length; index++) {
    const prior = groups.at(-1);
    if (prior && beats[prior[0]].sceneId === beats[index].sceneId && load(prior) + loads[index].estimateMs <= durationTarget * 1000 * .85) prior.push(index);
    else groups.push([index]);
  }
  const recommendedCount = groups.length, sceneCount = new Set(beats.map(beat => beat.sceneId)).size;
  const desired = requestedCount === null ? groups.length : Math.min(beats.length, Math.max(sceneCount, requestedCount));
  while (groups.length > desired) {
    let best = -1, cost = Infinity;
    for (let i = 0; i < groups.length - 1; i++) if (beats[groups[i][0]].sceneId === beats[groups[i + 1][0]].sceneId && load(groups[i]) + load(groups[i + 1]) < cost) { best = i; cost = load(groups[i]) + load(groups[i + 1]); }
    if (best < 0) break;
    groups.splice(best, 2, [...groups[best], ...groups[best + 1]]);
  }
  while (groups.length < desired) {
    let best = -1;
    for (let i = 0; i < groups.length; i++) if (groups[i].length > 1 && (best < 0 || load(groups[i]) > load(groups[best]))) best = i;
    if (best < 0) break;
    const group = groups[best], total = load(group);
    let cut = 1, bestDiff = Infinity;
    for (let i = 1; i < group.length; i++) { const diff = Math.abs(total - 2 * load(group.slice(0, i))); if (diff < bestDiff) { cut = i; bestDiff = diff; } }
    groups.splice(best, 1, group.slice(0, cut), group.slice(cut));
  }
  if (groups.length > 80) fail('完整剧情需要超过80段，请先缩小分集范围');
  const starts = groups.map((group, index) => {
    if (index === 0) return 0;
    let position = spans.findIndex(span => span.id === beats[group[0]].sourceSpanIds[0]);
    while (position > 0 && spans[position - 1].kind === 'heading') position--;
    return spans[position].start;
  });
  const blocks = groups.map((group, index) => {
    const sourceSpanIds = group.flatMap(i => beats[i].sourceSpanIds);
    const start = starts[index];
    const end = starts[index + 1] ?? source.length;
    const text = source.slice(start, end);
    return { index: index + 1, text, sourceSpanIds, beatIds: group.map(i => beats[i].id), chars: [...text].length, estimateMs: load(group), dialogueChars: group.reduce((n, i) => n + loads[i].dialogueChars, 0), preview: [...text.replace(/\s+/gu, ' ').trim()].slice(0, 50).join('') };
  });
  const blockFacts = groups.map((group, index) => ({ index: index + 1, sceneIds: [beats[group[0]].sceneId], entityIds: unique(group.flatMap(i => beats[i].entityIds)), beatIds: blocks[index].beatIds,
    events: group.map(i => beats[i].event), openingState: beats[group[0]].openingState, closingState: beats[group.at(-1)].closingState }));
  const warnings = [];
  if (repaired > 0) warnings.push(`模型漏/重了 ${repaired} 处原文片段归属，已按原文顺序并入相邻事件；请复核受影响段落。`);
  if (sceneReturns > 0) warnings.push(`原文中有 ${sceneReturns} 处离开后返回同一地点，已自动建立新的连续场景身份；请复核受影响段落。`);
  if (requestedCount !== null && requestedCount !== groups.length) warnings.push(`期望${requestedCount}段，完整场景和事件边界支持${sceneCount}–${beats.length}段；本次建议${groups.length}段，请核对后确认。`);
  for (const block of blocks) {
    if (block.estimateMs > durationTarget * 1000) warnings.push(`第${block.index}段的对白/事件负荷估计约${Math.ceil(block.estimateMs / 1000)}秒，超过${durationTarget}秒；请增加期望段数或调整分集。完整事件不能自动切开。`);
    if (block.dialogueChars > durationTarget * DIALOGUE_CHARS_PER_SECOND) warnings.push(`第${block.index}段对白约${block.dialogueChars}字，当前段长可能无法完整表达。`);
  }
  return { blocks, facts: { ...plan, blocks: blockFacts }, grouping: { version: STORY_GROUPING_VERSION, requestedCount, recommendedCount, actualCount: blocks.length, sceneCount, eventCount: beats.length, warnings } };
}

/** 确认、重试和保存复用相同的分组结构核验。 */