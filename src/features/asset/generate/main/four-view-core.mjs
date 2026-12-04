// 场景四视图的纯逻辑：四视角顺序、文本编译、2×2 分隔线检测与裁切矩形。
// 不依赖 Electron，scripts/test 可以直接跑；解码与真正裁切留在 four-view.ts。

export const SCENE_VIEWS = [
  { key: 'front', label: '左上角｜平视全景' },
  { key: 'top', label: '右上角｜俯视视角' },
  { key: 'back', label: '左下角｜反向平视' },
  { key: 'back-top', label: '右下角｜反向俯视' },
];

export const SCENE_VIEW_KEYS = SCENE_VIEWS.map((view) => view.key);

const MIN_WIDTH = 300;
const MIN_HEIGHT = 160;
const TARGET_RATIO = 16 / 9;
const RATIO_TOLERANCE = 0.02;
const MIN_LINE_RATIO = 0.7;
const MAX_CENTER_DRIFT = 0.1;
const MAX_HALF_DRIFT = 0.03;
const BRIGHT_PIXEL = 190;

const MEDIA_WORDS = /真人|实拍|摄影|电影感|电影级|写实|超写实|半写实|插画|二次元|3D|三维|渲染|PBR|Octane|8K|胶片|镜头参数|焦距|光圈/u;

export function viewLabelOf(key) {
  return SCENE_VIEWS.find((view) => view.key === key)?.label ?? '';
}

/** 模型输出 → 稳定结构；缺段、过短或写成媒介词都判失败，不带着坏文本去出图。 */
export function normalizeSceneFourView(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('四视图结果格式无效');
  const text = (value, field, min) => {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`四视图缺少${field}`);
    const result = value.replace(/\s+/gu, ' ').trim();
    if (result.length < min) throw new Error(`四视图的${field}过短，无法支撑机位`);
    if (MEDIA_WORDS.test(result)) throw new Error(`四视图的${field}写入了媒介或镜头参数，应由项目画风决定`);
    return result;
  };
  const views = payload.views;
  if (!views || typeof views !== 'object') throw new Error('四视图缺少 views');
  return {
    structure: text(payload.structure, '空间结构', 20),
    materials: text(payload.materials, '材质', 10),
    light: text(payload.light, '光影', 10),
    views: Object.fromEntries(SCENE_VIEWS.map((view) => [view.key, text(views[view.key], view.label, 30)])),
  };
}

/** 存进 four_view_prompt 的稳定文本；标题与顺序固定，出图模板按同一份顺序拼。 */
export function compileSceneFourViewText(value) {
  return [
    `【空间结构】${value.structure}`,
    `【材质】${value.materials}`,
    `【光影】${value.light}`,
    ...SCENE_VIEWS.map((view) => `【${view.label}】${value.views[view.key]}`),
  ].join('\n');
}

function brightRatioAt(bitmap, width, height, direction, index) {
  const crossLength = direction === 'vertical' ? height : width;
  const step = Math.max(1, Math.floor(crossLength / 720));
  let bright = 0;
  let count = 0;
  for (let cross = 0; cross < crossLength; cross += step) {
    const x = direction === 'vertical' ? index : cross;
    const y = direction === 'vertical' ? cross : index;
    const offset = (y * width + x) * 4;
    const brightness = ((bitmap[offset] ?? 0) + (bitmap[offset + 1] ?? 0) + (bitmap[offset + 2] ?? 0)) / 3;
    if (brightness >= BRIGHT_PIXEL) bright += 1;
    count += 1;
  }
  return count ? bright / count : 0;
}

function findDivider(bitmap, width, height, direction) {
  const length = direction === 'vertical' ? width : height;
  const center = Math.floor(length / 2);
  const radius = Math.max(8, Math.floor(length * MAX_CENTER_DRIFT));
  let best = { index: center, ratio: 0 };
  for (let index = Math.max(1, center - radius); index <= Math.min(length - 2, center + radius); index += 1) {
    const ratio = brightRatioAt(bitmap, width, height, direction, index);
    if (ratio > best.ratio) best = { index, ratio };
  }
  return best;
}

/** 四格必须等大：中线两侧的像素差不超过 3%。 */
function evenHalves(length, index) {
  const first = index;
  const second = length - index;
  return Math.abs(first - second) <= length * MAX_HALF_DRIFT;
}

export function validateFourViewBitmap(input) {
  const { bitmap, width, height } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < MIN_WIDTH || height < MIN_HEIGHT) {
    return { valid: false, reason: '四视图图片尺寸过小，无法切分' };
  }
  if (!bitmap || bitmap.length < width * height * 4) return { valid: false, reason: '四视图像素数据不完整' };
  if (Math.abs(width / height - TARGET_RATIO) / TARGET_RATIO > RATIO_TOLERANCE) {
    return { valid: false, reason: '四视图不是 16:9 横版画幅' };
  }
  const vertical = findDivider(bitmap, width, height, 'vertical');
  const horizontal = findDivider(bitmap, width, height, 'horizontal');
  if (vertical.ratio < MIN_LINE_RATIO || horizontal.ratio < MIN_LINE_RATIO) {
    return { valid: false, reason: '未检测到贯穿画面的 2×2 白色分隔线' };
  }
  if (!evenHalves(width, vertical.index) || !evenHalves(height, horizontal.index)) {
    return { valid: false, reason: '四个画格尺寸不均等' };
  }
  return { valid: true, reason: '', vertical, horizontal };
}

/** 按检测到的中线切四块；内缩 2px 把白线本身去掉，避免细白边进入参考图。 */
export function fourViewCropRects(width, height, verticalIndex, horizontalIndex, inset = 2) {
  const xs = [0, verticalIndex + inset];
  const xe = [verticalIndex - inset, width];
  const ys = [0, horizontalIndex + inset];
  const ye = [horizontalIndex - inset, height];
  const rects = [];
  for (let row = 0; row < 2; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      const x = xs[column];
      const y = ys[row];
      const w = xe[column] - x;
      const h = ye[row] - y;
      if (w <= 0 || h <= 0) throw new Error('四视图裁切范围无效');
      rects.push({ key: SCENE_VIEW_KEYS[row * 2 + column], x, y, width: w, height: h });
    }
  }
  return rects;
}
