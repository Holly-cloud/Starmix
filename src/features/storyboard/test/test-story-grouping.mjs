import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStorySources, normalizeStoryBeats, regroupStory } from '../main/plan/story-grouping.mjs';
import { validateStoryBeats, validateStoryGrouping } from '../main/check/validate.mjs';
import { normalizeFactPlan, markFactEdits } from '../main/plan/split-provenance.mjs';
import { validatePlannedDraft } from '../main/check/validate.mjs';
const source = '第8章 引气修炼\r\n隔天，陆景行到教室门口。陆景行停下，望向室内。\r\n随后陆景行来到走廊。陆景行打开窗户。';
function planFor(text, sceneAt = () => 'classroom') {
  const spans = buildStorySources(text), body = spans.filter(s => s.kind === 'body');
  const beats = body.map((span, i) => ({ id: 'beat_' + i, sceneId: sceneAt(span, i), kind: 'action', sourceSpanIds: [span.id], entityIds: ['hero'], event: span.text, openingState: '原文起始状态', closingState: '原文结束状态' }));
  return { spans, plan: { scenes: [...new Set(beats.map(b => b.sceneId))].map(id => ({ id, location: null, time: null, status: 'unknown', sourceSpanIds: [body[0].id] })), entities: [{ id:'hero', name:'陆景行', aliases:[], type:'character', sourceSpanIds:body.map(s=>s.id), assetId:null }], beats, blocks:[] } };
}
test('原文坐标精确且覆盖重复句、CRLF、章节标题与所有正文', () => {
  const text='第8章 入学\r\n陆景行停下。陆景行停下。\r\n---\r\n陆景行转身。'; const spans=buildStorySources(text);
  for(const span of spans) assert.equal(text.slice(span.start,span.end),span.text);
  assert.equal(spans.filter(s=>s.text==='陆景行停下。').length,2);
  assert.equal(spans.map(s=>s.text).join('').replace(/\s+/gu,''),text.replace(/\s+|---/gu,''));
});
test('章节编号开头的正文长句不能误作标题而漏出事件覆盖',()=>{
  const spans=buildStorySources('第三章里面提过这件事，陆景行现在才想起来。');assert.ok(spans.every(span=>span.kind==='body'));
});
test('引号内多句、嵌套括号和跨行对白保持完整，不在逗号处分裂',()=>{
  const text='陆景行说“等一下，不要走。\n我还要问你（很重要，别忘了）！”然后转身。';
  const spans=buildStorySources(text); assert.equal(spans.length,1); assert.equal(spans[0].text,text);
  assert.equal(buildStorySources('陆景行：不要走。我还有话要说！').length,1);
});
test('先按连续场景分组，期望1段时不会把教室和走廊硬并',()=>{
  const {spans,plan}=planFor(source,(span,i)=>i<4?'classroom':'hallway'); const result=regroupStory(source,spans,plan,{durationTarget:15,requestedCount:1});
  assert.equal(result.blocks.length,2); assert.ok(result.grouping.warnings.some(w=>w.includes('期望1段')));
  assert.deepEqual(result.blocks.map(b=>b.text).join(''),source); assert.deepEqual(validateStoryGrouping(result.facts,result.blocks,spans),[]);
});
test('同场多个交付段只在完整事件边界切，起止状态取边界事件',()=>{
  const {spans,plan}=planFor(source); plan.beats[0].sourceSpanIds.push(...plan.beats[1].sourceSpanIds); plan.beats.splice(1,1);
  const result=regroupStory(source,spans,plan,{durationTarget:15,requestedCount:3});
  assert.equal(result.blocks.length,3); assert.deepEqual(result.blocks.flatMap(b=>b.beatIds),plan.beats.map(b=>b.id));
  assert.deepEqual(result.blocks[0].sourceSpanIds.slice(0,2),plan.beats[0].sourceSpanIds);
  assert.equal(result.facts.blocks[0].openingState,plan.beats[0].openingState);
});
test('期望过多段时明确提示，不拆对白或捏造事件凑数',()=>{
  const {spans,plan}=planFor('陆景行：这是不能拆开的完整对白。'); const result=regroupStory('陆景行：这是不能拆开的完整对白。',spans,plan,{durationTarget:15,requestedCount:10});
  assert.equal(result.blocks.length,1); assert.ok(result.grouping.warnings.some(w=>w.includes('期望10段')));
});
test('拒绝漏文、重复、换序、虚构来源及跨原文标题事件',()=>{
  const {spans,plan}=planFor(source);
  for(const mutate of [p=>p.beats.pop(),p=>p.beats[1].sourceSpanIds.push(p.beats[0].sourceSpanIds[0]),p=>p.beats.reverse(),p=>p.beats[0].sourceSpanIds[0]='fake']) {const p=structuredClone(plan);mutate(p);assert.ok(validateStoryBeats(p,spans).length);}
  const s=buildStorySources('【场景1】教室\n陆景行坐下。\n【场景2】走廊\n陆景行站起。'); const p=planFor('陆景行坐下。').plan;p.beats[0].sourceSpanIds=s.filter(x=>x.kind==='body').map(x=>x.id);assert.ok(validateStoryBeats(p,s).some(e=>e.includes('标题')));
});
test('返回同名地点必须新建连续场景身份，防止离场后的反向拼接',()=>{
  const {spans,plan}=planFor('陆景行坐下。陆景行走出。陆景行回来。',(s,i)=>['room','hall','room'][i]);
  assert.ok(validateStoryBeats(plan,spans).some(e=>e.includes('返回')));
  plan.beats[2].sceneId='room_return';plan.scenes.push({...plan.scenes[0],id:'room_return'});assert.deepEqual(validateStoryBeats(plan,spans),[]);
});
test('模型复用旧场景身份时自动派生新的连续场景，地点实体保持共用',()=>{
  const text='陆景行坐下。陆景行走出。陆景行回来。陆景行又走出。陆景行再回来。';
  const {spans,plan}=planFor(text,(s,i)=>['room','hall','room','hall','room'][i]);
  plan.scenes.find(scene=>scene.id==='room').entityId='place_room';
  plan.scenes.find(scene=>scene.id==='hall').entityId='place_hall';
  const result=regroupStory(text,spans,plan,{durationTarget:15});
  assert.deepEqual(result.facts.beats.map(beat=>beat.sceneId),['room','hall','room_r2','hall_r2','room_r3']);
  assert.equal(result.facts.scenes.filter(scene=>scene.id==='room_r2')[0].entityId,'place_room');
  assert.equal(result.facts.scenes.filter(scene=>scene.id==='hall_r2')[0].entityId,'place_hall');
  assert.ok(result.grouping.warnings.some(w=>w.includes('返回同一地点')));
  assert.deepEqual(validateStoryGrouping(result.facts,result.blocks,spans),[]);
});
test('剧本场景标题属于新段原文，正文与标题均不丢失或串到前场',()=>{
  const text='【场景1】教室\n陆景行坐下。\n【场景2】走廊\n陆景行打开窗户。';const {spans,plan}=planFor(text,(s,i)=>'scene_'+i);
  const result=regroupStory(text,spans,plan,{durationTarget:30,requestedCount:1});
  assert.equal(result.blocks.length,2);assert.ok(result.blocks[1].text.startsWith('【场景2】'));assert.ok(!result.blocks[0].text.includes('场景2'));assert.equal(result.blocks.map(b=>b.text).join(''),text);
});
test('对白负荷超出段长时保留完整事件并发出可定位提示',()=>{
  const text='陆景行：'+ '我要说明这件事'.repeat(20)+'。';const {spans,plan}=planFor(text);plan.beats[0].kind='dialogue';
  const result=regroupStory(text,spans,plan,{durationTarget:15});assert.equal(result.blocks.length,1);assert.ok(result.blocks[0].dialogueChars>60);assert.ok(result.grouping.warnings.some(w=>w.includes('第1段')));
});
test('确认时不能伪造事件身份或改变分段场景边界',()=>{
  const {spans,plan}=planFor(source);const result=regroupStory(source,spans,plan,{durationTarget:15,requestedCount:2});
  const edited=structuredClone(result.facts);edited.beats[0].event='伪造事件';assert.throws(()=>markFactEdits(result.facts,edited),/事件身份/);
  edited.beats=result.facts.beats;edited.blocks[0].beatIds=[];assert.ok(validateStoryGrouping(edited,result.blocks,spans).length);
  assert.equal(normalizeFactPlan(result.facts).beats.length,plan.beats.length);
});
test('重复发生的同名事件完整保留，未编辑的规划不会误标人工修订',()=>{
  const text='陆景行转身。陆景行转身。';const {spans,plan}=planFor(text);plan.beats.forEach(beat=>beat.event='陆景行转身');
  const result=regroupStory(text,spans,plan,{durationTarget:15});const normalized=normalizeFactPlan(result.facts);
  assert.deepEqual(normalized.blocks[0].events,['陆景行转身','陆景行转身']);
  const sealed=markFactEdits(result.facts,result.facts);assert.equal(sealed.blocks[0].userEdited,false);
});
test('镜头需承载本段每个事件，事件、场景与原文须对应',()=>{
  const {spans,plan}=planFor('陆景行坐下。陆景行打开书本。');const result=regroupStory('陆景行坐下。陆景行打开书本。',spans,plan,{durationTarget:15});const facts=result.facts.blocks[0],block=result.blocks[0];
  const shot={sceneId:'classroom',entityIds:['hero'],sourceSpanIds:block.sourceSpanIds,beatIds:block.beatIds,cast:[]};
  assert.deepEqual(validatePlannedDraft({shots:[shot]},facts,block,result.facts,[]),[]);
  assert.ok(validatePlannedDraft({shots:[{...shot,beatIds:[block.beatIds[0]]}]},facts,block,result.facts,[]).some(e=>e.includes('事件未')));
  assert.ok(validatePlannedDraft({shots:[{...shot,beatIds:['invented']}]},facts,block,result.facts,[]).length);
  assert.ok(validatePlannedDraft({shots:[{...shot,beatIds:[block.beatIds[1]]},{...shot,beatIds:[block.beatIds[0]]}]},facts,block,result.facts,[]).some(error=>error.includes('事件顺序')));
});
test('旧规划无事件字段时保持兼容，新事件输入拒绝无效类型与重复依据',()=>{
  assert.deepEqual(validateStoryGrouping({blocks:[]},[],[]),[]);
  const {plan}=planFor('陆景行坐下。');assert.throws(()=>normalizeStoryBeats([{...plan.beats[0],kind:'dream_guess'}]));assert.throws(()=>normalizeStoryBeats([{...plan.beats[0],sourceSpanIds:['a','a']}]));
});
test('多组段长和段数下，始终逐字保留原文、按顺序覆盖事件且不跨场景',()=>{
  for(let n=1;n<=24;n++){const text=Array.from({length:n},(_,i)=>'陆景行完成第'+i+'个动作。').join('\n');const {spans,plan}=planFor(text,(s,i)=>'scene_'+Math.floor(i/4));for(const durationTarget of [15,20,30])for(const requestedCount of [null,1,3,12,40]){const result=regroupStory(text,spans,plan,{durationTarget,requestedCount});assert.equal(result.blocks.map(b=>b.text).join(''),text);assert.deepEqual(validateStoryGrouping(result.facts,result.blocks,spans),[]);}}
});
test('模型漏抄/重抄片段归属时确定性修补并警告，不再整单报废',()=>{
  const {spans,plan}=planFor(source);
  const body=spans.filter(s=>s.kind==='body');
  // 漏掉第 2 个片段、把第 3 个片段重抄进第一个事件
  plan.beats[1].sourceSpanIds=[];
  plan.beats[0].sourceSpanIds.push(body[2].id);
  const result=regroupStory(source,spans,plan,{durationTarget:15,requestedCount:null});
  assert.ok(result.grouping.warnings.some(w=>w.includes('原文片段归属')));
  assert.equal(result.blocks.map(b=>b.text).join(''),source);
  assert.deepEqual(validateStoryGrouping(result.facts,result.blocks,spans),[]);
});
