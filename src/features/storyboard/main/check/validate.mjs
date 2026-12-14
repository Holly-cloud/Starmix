// 拆镜域唯一校验入口：技能检查器 + 来源/事实/镜头约束 + 事件/分段覆盖。
// 分组（story-grouping）与来源归一（split-provenance）只负责构造，判定集中在这里。
// 不依赖 Electron 与数据库，可离线测试。
import { validatePriorReferences } from '../source/prior-context-read.mjs';
import { unsupportedSplitAssets } from '../generate/split-grounding.mjs';

const compact = (text) => String(text ?? '').replace(/\s+/g, '');
const parallelPlaces = /[\/／、|｜&＆+＋]/;
const unique = (values) => [...new Set(values)];
const fail = (message) => { throw new Error(message); };

export { KNOWN_CHECKS, runChecks } from '../../../../platform/render/skill-checks.mjs';

export function validateFactPlan(plan, blocks, spans, assets = [], priorContext) {
  const messages = [...validateStoryGrouping(plan, blocks, spans), ...validatePriorReferences(plan, priorContext)];
  const spanMap = new Map(spans.map((span) => [span.id, span]));
  const sceneMap = new Map(plan.scenes.map((scene) => [scene.id, scene]));
  const entityMap = new Map(plan.entities.map((entity) => [entity.id, entity]));
  if (!plan.scenes.length || sceneMap.size !== plan.scenes.length || entityMap.size !== plan.entities.length) messages.push('场景或实体身份为空或重复');
  const evidence = (ids, label) => {
    if (!ids.length || ids.some((id) => !spanMap.has(id))) messages.push(label + '缺少有效的原文依据');
    return compact(ids.map((id) => spanMap.get(id)?.text ?? '').join('\n'));
  };
  for (const scene of plan.scenes) {
    const source = evidence(scene.sourceSpanIds, '场景 ' + scene.id);
    if (!/^[\w-]{1,80}$/.test(scene.id)) messages.push('场景身份格式不合法');
    if (scene.entityId && (!entityMap.has(scene.entityId) || entityMap.get(scene.entityId).type !== 'scene')) messages.push('场景的视觉实体引用无效');
    const place = entityMap.get(scene.entityId);
    if (scene.location && place && ![place.name, ...place.aliases].some((name) => compact(name) === compact(scene.location))) messages.push('场景地点与对应的故事实体称呼不同，请在场景栏统一修改');
    if (scene.location && parallelPlaces.test(scene.location)) messages.push('地点“' + scene.location + '”并列了多个地点，请按连续时空拆成多个场景，每个场景只写一个地点');
    if (scene.status !== 'user') {
      if (scene.location && !scene.inheritedFrom?.location && !source.includes(compact(scene.location))) messages.push('地点“' + scene.location + '”没有对应原文，请保留原文称呼或由用户指定');
      if (scene.time && !scene.inheritedFrom?.time && !source.includes(compact(scene.time))) messages.push('时间“' + scene.time + '”没有对应原文，请保留原文称呼或由用户指定');
    }
  }
  for (const entity of plan.entities) {
    const source = evidence(entity.sourceSpanIds, '实体 ' + entity.name);
    if (!/^[\w-]{1,80}$/.test(entity.id) || !entity.name || !['character', 'scene', 'prop'].includes(entity.type)) messages.push('人物或资产实体格式不合法');
    if (entity.type === 'scene' && parallelPlaces.test(entity.name)) messages.push('场景实体“' + entity.name + '”并列了多个地点，请拆成独立的场景实体');
    if (!entity.userEdited && !entity.priorFactIds?.length && [entity.name, ...entity.aliases].some((name) => !source.includes(compact(name)))) messages.push('实体“' + entity.name + '”或别名没有对应原文');
    if (entity.assetId) {
      const asset = assets.find((item) => item.id === entity.assetId);
      if (!asset || !asset.versionId || asset.type !== entity.type) messages.push('实体“' + entity.name + '”的资产绑定无效或尚无造型版本');
    }
  }
  if (plan.blocks.length !== blocks.length || new Set(plan.blocks.map((block) => block.index)).size !== blocks.length) messages.push('剧情规划遗漏或重复了原文段落');
  for (const block of blocks) {
    const facts = plan.blocks.find((item) => item.index === block.index);
    if (!facts || !facts.sceneIds.length || !facts.events.length) { messages.push('第 ' + block.index + ' 段缺少场景或事件'); continue; }
    if (facts.sceneIds.some((id) => !sceneMap.has(id)) || facts.entityIds.some((id) => !entityMap.has(id))) messages.push('第 ' + block.index + ' 段引用了不存在的场景或人物');
    if (facts.sceneIds.some((id) => { const scene = sceneMap.get(id); return scene?.location && scene.entityId && !facts.entityIds.includes(scene.entityId); })) messages.push('第 ' + block.index + ' 段未包含场景对应的出场对象');
  }
  return [...new Set(messages)];
}

export function validateSplitCoverage(items, blocks, snapshotId, options = {}) {
  const allowPartial = options.allowPartial === true;
  if (!snapshotId || !items.length || (!allowPartial && items.length !== blocks.length)) fail('这次分镜没有覆盖全部原文，请先补齐失败或待生成的段落');
  const blockIndexes = new Set(blocks.map((block) => block.index));
  const seen = new Set();
  let previous = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const expected = allowPartial ? item.sourceIndex : blocks[index].index;
    if (item.snapshotId !== snapshotId || item.sourceIndex !== expected || !blockIndexes.has(item.sourceIndex) || item.sourceIndex <= previous || seen.has(item.sourceIndex)) fail('分镜来源或顺序与已确认的规划不一致，请重新核对');
    seen.add(item.sourceIndex);
    previous = item.sourceIndex;
  }
}

/** 标识检查是确定性防线；不宣称它能代替人对自由文本的判断。 */
export function validatePlannedDraft(draft, facts, block, plan, assets) {
  const errors = [];
  if (!Array.isArray(draft.shots) || !draft.shots.length) return ['这一段缺少镜头'];
  const allowedAssetIds = new Set(plan.entities.filter((entity) => facts.entityIds.includes(entity.id)).map((entity) => entity.assetId));
  const storyWords = [block.text, ...plan.entities.filter((entity) => facts.entityIds.includes(entity.id)).flatMap((entity) => [entity.name, ...entity.aliases])].join('\n').normalize('NFKC').toLowerCase();
  // 道具名出现在画面描述里只是正常措辞（如“掏出手机”），不代表绑定或串场；场景与人物被替换才会改变本段事实。
  const excludedNames = assets.filter((asset) => asset.type !== 'prop' && !allowedAssetIds.has(asset.id) && !storyWords.includes(asset.name.normalize('NFKC').toLowerCase())).map((asset) => asset.name);
  const unrelated = unsupportedSplitAssets(draft, excludedNames);
  if (unrelated.length) errors.push('生成内容引用了本段原文和规划以外的资产：' + unrelated.join('、'));
  const expectedIds = new Set(facts.entityIds);
  const used = new Set();
  const usedEntities = new Set();
  const usedScenes = new Set();
  let lastScene = -1, lastBeatStart = -1, lastBeatEnd = -1;
  for (const [index, shot] of draft.shots.entries()) {
    const label = '第 ' + (index + 1) + ' 镜';
    if (!facts.sceneIds.includes(shot.sceneId)) errors.push(label + '的场景不属于已确认的本段');
    const sceneIndex = facts.sceneIds.indexOf(shot.sceneId);
    if (sceneIndex >= 0 && sceneIndex < lastScene) errors.push(label + '的转场顺序与已确认的规划不同');
    lastScene = Math.max(lastScene, sceneIndex);
    usedScenes.add(shot.sceneId);
    const scene = plan.scenes.find((item) => item.id === shot.sceneId);
    if (scene?.location && scene.entityId && !(shot.entityIds ?? []).includes(scene.entityId)) errors.push(label + '没有引用本镜场景的视觉实体');
    for (const id of shot.entityIds ?? []) usedEntities.add(id);
    if (!Array.isArray(shot.entityIds) || shot.entityIds.some((id) => !expectedIds.has(id))) errors.push(label + '的出场实体不属于已确认的本段');
    if (!Array.isArray(shot.sourceSpanIds) || !shot.sourceSpanIds.length || shot.sourceSpanIds.some((id) => !block.sourceSpanIds.includes(id))) errors.push(label + '缺少属于本段的原文依据');
    for (const id of shot.sourceSpanIds ?? []) used.add(id);
    if (facts.beatIds) {
      if (!Array.isArray(shot.beatIds) || !shot.beatIds.length || shot.beatIds.some(id => !facts.beatIds.includes(id))) errors.push(label + '缺少属于本段的事件依据');
      const positions = (shot.beatIds ?? []).map(id => facts.beatIds.indexOf(id));
      if (positions.length && positions.every(position => position >= 0)) {
        const first = Math.min(...positions), last = Math.max(...positions);
        if (first < lastBeatStart || last < lastBeatEnd || positions.some((position, i) => i > 0 && position < positions[i - 1])) errors.push(label + '的事件顺序与已确认规划不同');
        lastBeatStart = Math.max(lastBeatStart, first); lastBeatEnd = Math.max(lastBeatEnd, last);
      }
      for (const id of shot.beatIds ?? []) {
        const beat = plan.beats?.find(item => item.id === id);
        if (beat && (beat.sceneId !== shot.sceneId || !beat.sourceSpanIds.some(spanId => shot.sourceSpanIds?.includes(spanId)))) errors.push(label + '的事件、场景和原文依据不一致');
      }
    }
    const allowedNames = new Set((shot.entityIds ?? []).map((id) => {
      const entity = plan.entities.find((item) => item.id === id);
      return assets.find((asset) => asset.id === entity?.assetId)?.name;
    }).filter(Boolean));
    if ((shot.cast ?? []).some((name) => !allowedNames.has(name))) errors.push(label + '使用了未经本段实体绑定的资产');
  }
  if (facts.beatIds?.some(id => !draft.shots.some(shot => shot.beatIds?.includes(id)))) errors.push('本段有已确认事件未被任何镜头承载');
  if (block.sourceSpanIds.some((id) => !used.has(id))) errors.push('本段有原文片段未被任何镜头引用，请核对是否漏掉事件');
  if (facts.entityIds.some((id) => !usedEntities.has(id))) errors.push('本段有已确认的出场对象未被任何镜头引用');
  if (facts.sceneIds.some((id) => !usedScenes.has(id))) errors.push('本段有已确认的场景未被任何镜头承载');
  return [...new Set(errors)];
}
export function validateStoryBeats(plan, spans) {
  const messages = [], beats = plan.beats ?? [], body = spans.filter(span => span.kind === 'body');
  if (!beats.length || new Set(beats.map(beat => beat.id)).size !== beats.length) messages.push('事件身份缺失或重复');
  if (JSON.stringify(beats.flatMap(beat => beat.sourceSpanIds)) !== JSON.stringify(body.map(span => span.id))) messages.push('事件必须按原文顺序完整覆盖正文，每个原文片段恰好一次');
  const seenScenes = new Set(), positions = new Map(spans.map((span, index) => [span.id, index]));
  let lastScene = null;
  for (const beat of beats) {
    if (!plan.scenes.some(scene => scene.id === beat.sceneId) || beat.entityIds.some(id => !plan.entities.some(entity => entity.id === id))) messages.push('事件引用了不存在的场景或出场对象');
    if (beat.sceneId !== lastScene) {
      if (seenScenes.has(beat.sceneId)) messages.push('离开后返回同一地点，必须建立新的连续场景身份');
      seenScenes.add(beat.sceneId); lastScene = beat.sceneId;
    }
    const first = positions.get(beat.sourceSpanIds[0]), last = positions.get(beat.sourceSpanIds.at(-1));
    if (first === undefined || last === undefined || spans.slice(first + 1, last).some(span => span.kind === 'heading')) messages.push('一个事件不能跨越原文场景或章节标题');
  }
  for (let i = 1; i < beats.length; i++) {
    const left = positions.get(beats[i - 1].sourceSpanIds.at(-1)), right = positions.get(beats[i].sourceSpanIds[0]);
    if (left !== undefined && right !== undefined && spans.slice(left + 1, right).some(span => span.kind === 'heading') && beats[i - 1].sceneId === beats[i].sceneId) messages.push('原文场景/章节标题两侧需要分别规划连续场景');
  }
  return unique(messages);
}
export function validateStoryGrouping(plan, blocks, spans) {
  if (!plan.beats) return [];
  const errors = validateStoryBeats(plan, spans), beatMap = new Map(plan.beats.map(beat => [beat.id, beat]));
  if (JSON.stringify(blocks.flatMap(block => block.beatIds ?? [])) !== JSON.stringify(plan.beats.map(beat => beat.id))) errors.push('分段必须按原文顺序完整覆盖事件，不得拆开、遗漏或重复事件');
  for (const block of blocks) {
    const facts = plan.blocks.find(item => item.index === block.index), beats = (block.beatIds ?? []).map(id => beatMap.get(id)).filter(Boolean);
    if (!beats.length || new Set(beats.map(beat => beat.sceneId)).size !== 1) errors.push('每段必须由同一连续场景的完整事件组成');
    if (JSON.stringify(block.sourceSpanIds) !== JSON.stringify(beats.flatMap(beat => beat.sourceSpanIds))) errors.push('分段来源与事件原文依据不一致');
    if (JSON.stringify(facts?.beatIds) !== JSON.stringify(block.beatIds) || JSON.stringify(facts?.sceneIds) !== JSON.stringify(unique(beats.map(beat => beat.sceneId)))) errors.push('已确认分段的事件或连续场景边界发生变化，请重新分析');
  }
  return unique(errors);
}

