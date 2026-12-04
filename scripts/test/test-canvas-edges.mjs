// 旧画布迁移使用的素材位规则：老数据没有 slot 时按来源类型兜底。
// 用法：node scripts/test/test-canvas-edges.mjs
import { EDGE_SLOTS, defaultSlotOf } from '../../src/platform/canvas/edge-rules.mjs';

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

check('素材位固定为四种', () => {
  eq(EDGE_SLOTS.join(','), 'first,last,image,audio', '槽位');
});
check('老图片边默认落在参考图', () => {
  eq(defaultSlotOf('local_image'), 'image', '图片');
  eq(defaultSlotOf('image'), 'image', '生成图');
});
check('音频来源默认落在参考音频', () => {
  eq(defaultSlotOf('local_audio'), 'audio', '音频');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
