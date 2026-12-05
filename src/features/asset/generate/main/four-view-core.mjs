// 场景四视图的纯逻辑：四视角顺序与文本编译。
// 不依赖 Electron，scripts/test 可以直接跑。

export const SCENE_VIEWS = [
  { key: 'front', label: '左上角｜平视全景' },
  { key: 'top', label: '右上角｜俯视视角' },
  { key: 'back', label: '左下角｜反向平视' },
  { key: 'back-top', label: '右下角｜反向俯视' },
];

const MEDIA_WORDS = /真人|实拍|摄影|电影感|电影级|写实|超写实|半写实|插画|二次元|3D|三维|渲染|PBR|Octane|8K|胶片|镜头参数|焦距|光圈/u;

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
