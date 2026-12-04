// 分镜铺入画布的坐标规则：资产网格在左、段列在右，段按 seq 定位。
// 用法：node scripts/test/test-seed-layout.mjs
import { SEED_LAYOUT, assetGridPosition, segmentPosition } from '../../src/platform/canvas/seed-layout.mjs';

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

check('资产从原点起按行排满一列再换行', () => {
  const first = assetGridPosition(0);
  eq(first.x, 0, '第 1 张 x');
  eq(first.y, 0, '第 1 张 y');
  const last = assetGridPosition(SEED_LAYOUT.assetColumns - 1);
  eq(last.y, 0, '整行仍在第一行');
  const next = assetGridPosition(SEED_LAYOUT.assetColumns);
  eq(next.x, 0, '换行回到第一列');
  eq(next.y, SEED_LAYOUT.assetRowStep, '换行下移一行');
});

check('资产网格不压到段列', () => {
  const widest = (SEED_LAYOUT.assetColumns - 1) * SEED_LAYOUT.assetColumnStep;
  if (widest >= SEED_LAYOUT.videoX) throw new Error(`最右资产列 ${widest} 压到了段列 ${SEED_LAYOUT.videoX}`);
  if (SEED_LAYOUT.videoX - widest > SEED_LAYOUT.assetColumnStep * 2) throw new Error('资产区与段列之间留白过大');
});

check('段按 seq 自上而下，满一列后换到右边一列', () => {
  const first = segmentPosition(1);
  const second = segmentPosition(2);
  eq(first.x, SEED_LAYOUT.videoX, '段列 x');
  eq(first.y, 0, '第 1 段 y');
  eq(second.y - first.y, SEED_LAYOUT.videoStep, '相邻段间距');
  const lastInColumn = segmentPosition(SEED_LAYOUT.videoPerColumn);
  eq(lastInColumn.x, SEED_LAYOUT.videoX, '整列仍在第一列');
  const nextColumn = segmentPosition(SEED_LAYOUT.videoPerColumn + 1);
  eq(nextColumn.x, SEED_LAYOUT.videoX + SEED_LAYOUT.videoColumnStep, '换到第二列');
  eq(nextColumn.y, 0, '换列回到顶部');
});

check('段列不与资产网格重叠', () => {
  const widestAsset = (SEED_LAYOUT.assetColumns - 1) * SEED_LAYOUT.assetColumnStep;
  if (widestAsset >= SEED_LAYOUT.videoX) throw new Error('资产列压到了段列');
});

check('非法输入不产生负坐标', () => {
  eq(assetGridPosition(-3).x, 0, '负序号 x');
  eq(assetGridPosition(-3).y, 0, '负序号 y');
  eq(segmentPosition(0).y, 0, 'seq=0 y');
  eq(segmentPosition(Number.NaN).y, 0, 'seq 非数字 y');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
