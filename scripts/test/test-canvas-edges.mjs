// 画布连线结构规则：界面拖线与主进程存盘共用这一份。
// 用法：node scripts/test/test-canvas-edges.mjs
import {
  checkNewEdge,
  defaultSlotOf,
  slotOf,
  validateEdgeStructure,
} from '../../src/platform/canvas/edge-rules.mjs';

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
};
const eq = (actual, expected, message) => {
  if (actual !== expected) throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};
const assert = (value, message) => {
  if (!value) throw new Error(message);
};

console.log('[1] 新连一条边落在哪个素材位');
check('图片接视频，默认落在参考图', () => {
  const result = checkNewEdge('local_image', 'video', []);
  eq(result.ok, true, '应允许');
  eq(result.slot, 'image', '槽位');
});
check('已经有首帧时，下一张图自动补尾帧', () => {
  const result = checkNewEdge('asset_image', 'video', [{ slot: 'first' }]);
  eq(result.slot, 'last', '补尾帧');
});
check('首尾帧齐了就不再收图', () => {
  const result = checkNewEdge('asset_image', 'video', [{ slot: 'first' }, { slot: 'last' }]);
  eq(result.ok, false, '应拒绝');
  assert(result.reason.includes('不能同时使用'), '说明互斥原因');
});
check('有参考图时再连图仍进参考图，不抢首尾帧', () => {
  const result = checkNewEdge('local_image', 'video', [{ slot: 'image' }, { slot: 'image' }]);
  eq(result.slot, 'image', '继续进参考图');
});
check('音频只能进视频的参考音频位', () => {
  eq(checkNewEdge('local_audio', 'video', []).slot, 'audio', '视频');
  eq(checkNewEdge('local_audio', 'image', []).ok, false, '图片节点不收音频');
  eq(checkNewEdge('local_audio', 'video', [{ slot: 'first' }]).ok, false, '首尾帧模式下不收音频');
});
check('视频结果不能当素材', () => {
  eq(checkNewEdge('video', 'video', []).ok, false, '视频→视频');
});
check('老数据没有 slot 时：图片算参考图，音频算参考音频', () => {
  eq(slotOf({ slot: null }, 'local_image'), 'image', '老图片边');
  eq(slotOf({ slot: null }, 'local_audio'), 'audio', '音频来源');
  eq(slotOf({ slide: 'first' }, 'local_image'), 'image', '脏值兜底');
  eq(defaultSlotOf('local_audio'), 'audio', '默认值');
});

console.log('\n[2] 存盘时的整体结构校验');
const kinds = new Map([
  ['img1', 'local_image'],
  ['img2', 'asset_image'],
  ['img3', 'image'],
  ['aud1', 'local_audio'],
  ['vid', 'video'],
  ['pic', 'image'],
  ['vid2', 'video'],
]);
const kindOf = (id) => kinds.get(id) ?? null;

check('多图 + 单音频 + 视频节点：合法', () => {
  const edges = [
    { id: 'e1', source: 'img1', target: 'vid', slot: 'image' },
    { id: 'e2', source: 'img2', target: 'vid', slot: 'image' },
    { id: 'e3', source: 'aud1', target: 'vid', slot: 'audio' },
  ];
  eq(validateEdgeStructure(edges, kindOf), null, '应通过');
});
check('老边（slot 为空）仍能通过', () => {
  const edges = [{ id: 'e1', source: 'img1', target: 'vid', slot: null }];
  eq(validateEdgeStructure(edges, kindOf), null, '按参考图处理');
});
check('首尾帧与参考图同时存在要拦', () => {
  const edges = [
    { id: 'e1', source: 'img1', target: 'vid', slot: 'first' },
    { id: 'e2', source: 'img2', target: 'vid', slot: 'last' },
    { id: 'e3', source: 'img3', target: 'vid', slot: 'image' },
  ];
  assert(validateEdgeStructure(edges, kindOf)?.includes('不能同时使用'), '应提示互斥');
});
check('两个首帧要拦', () => {
  const edges = [
    { id: 'e1', source: 'img1', target: 'vid', slot: 'first' },
    { id: 'e2', source: 'img2', target: 'vid', slot: 'first' },
  ];
  assert(validateEdgeStructure(edges, kindOf)?.includes('首帧只能有一个'), '应提示首帧唯一');
});
check('槽位与来源不匹配要拦', () => {
  const edges = [{ id: 'e1', source: 'img1', target: 'vid', slot: 'audio' }];
  assert(validateEdgeStructure(edges, kindOf)?.includes('不匹配'), '图片不能占音频位');
});
check('图片节点不接首帧', () => {
  const edges = [{ id: 'e1', source: 'img1', target: 'pic', slot: 'first' }];
  assert(validateEdgeStructure(edges, kindOf) !== null, '应拒绝');
});
check('两个视频节点各自成组，互不干扰', () => {
  const edges = [
    { id: 'e1', source: 'img1', target: 'vid', slot: 'first' },
    { id: 'e2', source: 'img2', target: 'vid', slot: 'last' },
    { id: 'e3', source: 'img3', target: 'vid2', slot: 'image' },
  ];
  eq(validateEdgeStructure(edges, kindOf), null, '应通过');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
