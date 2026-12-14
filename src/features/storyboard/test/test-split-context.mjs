import test from 'node:test';
import assert from 'node:assert/strict';
import { usedPriorFactIds, selectedPriorContext, priorEvidence, exactFactEvidence } from '../main/source/prior-context-read.mjs';
import { normalizeFactPlan, markFactEdits } from '../main/plan/split-provenance.mjs';
import { validateFactPlan } from '../main/check/validate.mjs';
import { buildStorySources, regroupStory } from '../main/plan/story-grouping.mjs';
const source = '陆景行推开门。陆景行坐下。', spans = buildStorySources(source), ids = spans.map(span => span.id);
const context = { enabled: true, note: '上一集确认依据', dependency: { episodeId: 'before' }, facts: ['location','time'].map((kind,index) => ({ id: 'prior_'+kind, kind, value: index ? '夜晚' : '教室', episodeId:'before',episodeSeq:7,episodeTitle:'前集',source:'novel',spans:[{id:'prior_source',start:0,end:12,text:'夜晚，陆景行在教室。',kind:'body'}] })) };
function fixture() {
  const facts = normalizeFactPlan({ scenes:[{id:'room',entityId:'place',location:'教室',time:'夜晚',status:'inherited',sourceSpanIds:ids,inheritedFrom:{location:'prior_location',time:'prior_time'}}],
    entities:[{id:'hero',name:'陆景行',type:'character',aliases:[],sourceSpanIds:ids},{id:'place',name:'教室',type:'scene',aliases:[],sourceSpanIds:ids,priorFactIds:['prior_location']}],
    beats:spans.map((span,index)=>({id:'beat_'+index,sceneId:'room',kind:'action',sourceSpanIds:[span.id],entityIds:['hero','place'],event:span.text})), });
  return regroupStory(source,spans,facts,{durationTarget:15});
}
test('仅有本次提供的已核验前文可证明缺省地点/时间，本集来源仍独立覆盖',()=>{
  const {facts,blocks}=fixture();assert.deepEqual(validateFactPlan(facts,blocks,spans,[],context),[]);
  assert.ok(validateFactPlan(facts,blocks,spans).length);assert.ok(validateFactPlan(facts,blocks,spans,[],{...context,enabled:false}).length);
  assert.deepEqual(blocks.flatMap(block=>block.sourceSpanIds),ids);
});
test('继承ID、事实类型与逐字值必须对应，未知字段或伪造事实不可绕过',()=>{
  for(const change of [scene=>scene.inheritedFrom.location='made_up',scene=>scene.inheritedFrom.location='prior_time',scene=>scene.location='上塘村',scene=>scene.inheritedFrom.character='prior_location',scene=>scene.status='source']){
    const {facts,blocks}=fixture();change(facts.scenes[0]);assert.ok(validateFactPlan(facts,blocks,spans,[],context).length);
  }
});
test('前集场景依据不能用于带入旧人物、别名或后续新场景',()=>{
  let {facts,blocks}=fixture();facts.entities[0].priorFactIds=['prior_location'];assert.ok(validateFactPlan(facts,blocks,spans,[],context).length);
  ({facts,blocks}=fixture());facts.entities[1].aliases=['旧仓库'];assert.ok(validateFactPlan(facts,blocks,spans,[],context).length);
  ({facts,blocks}=fixture());facts.scenes.push({...facts.scenes[0],id:'later'});assert.ok(validateFactPlan(facts,blocks,spans,[],context).some(error=>error.includes('第一个连续场景')));
});
test('人工改地点移除该字段继承，保留未改时间；前端不能伪造依据',()=>{
  const {facts}=fixture(),edited=structuredClone(facts);edited.scenes[0].location='走廊';edited.scenes[0].inheritedFrom.time='fake';edited.entities[1].name='走廊';
  const next=markFactEdits(facts,edited);assert.deepEqual(next.scenes[0].inheritedFrom,{time:'prior_time'});assert.equal(next.entities[1].priorFactIds,undefined);assert.equal(next.scenes[0].status,'user');
  assert.deepEqual(usedPriorFactIds(next),['prior_time']);
});
test('候选依据不等于实际依赖；逐段输入只带本段使用的事实',()=>{
  const {facts}=fixture();assert.deepEqual(usedPriorFactIds(facts),['prior_location','prior_time']);
  const selected=selectedPriorContext(context,facts,{sceneIds:[],entityIds:[]});assert.equal(selected.dependency,undefined);assert.deepEqual(selected.facts,[]);
  assert.equal(priorEvidence(selectedPriorContext(context,facts)).length,1);assert.equal(selectedPriorContext(undefined,facts),undefined);
});
test('前文证据只截足以逐字证明事实的片段，不灌入整场；超长证据拒绝',()=>{
  const proof=[{id:'irrelevant',text:'旧事件。'},{id:'place',text:'夜晚，陆景行在教室。'},{id:'later',text:'无关人物走远。'}];
  assert.deepEqual(exactFactEvidence(proof,'教室').map(span=>span.id),['place']);
  assert.deepEqual(exactFactEvidence([{text:'字'.repeat(2001)+'教室'}],'教室'),[]);
  assert.deepEqual(exactFactEvidence(proof,'上塘村'),[]);
  const disconnected=[{start:0,end:1,text:'教'},{start:4,end:5,text:'室'}];
  assert.deepEqual(exactFactEvidence(disconnected,'教室','教很远的室'),[]);
  assert.equal(exactFactEvidence([{start:0,end:1,text:'教'},{start:2,end:3,text:'室'}],'教室','教\n室').length,2);
});

test('清空继承地点和时间后可以保留待确定状态，不残留虚假的前集依赖',()=>{
  const {facts,blocks}=fixture(),edited=structuredClone(facts);
  edited.scenes[0].location=null;edited.scenes[0].time=null;edited.blocks[0].entityIds=['hero'];
  const next=markFactEdits(facts,edited);assert.deepEqual(usedPriorFactIds(next),[]);assert.deepEqual(validateFactPlan(next,blocks,spans,[],context),[]);
});
