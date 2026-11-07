export const ASSET_STYLE_PRESETS = [
  { id: 'unset', label: '待确定', direction: '' },
  { id: 'live-action', label: '真人影视', direction: '真人影视美术，真实人体比例与物理材质，自然可信的光影' },
  { id: 'anime', label: '二维动画', direction: '二维动画美术，统一线条与赛璐璐色块，角色、物件和环境保持相同的绘制语言' },
  { id: '3d', label: '三维动画', direction: '三维动画美术，统一的造型比例、模型表面处理与渲染语言' },
  { id: 'ink', label: '水墨国风', direction: '水墨绘画美术，统一笔触、墨色层次与留白，保持角色和物件结构可辨认' },
  { id: 'custom', label: '自定义', direction: '' },
];

// 属性顺序固定，使主进程保存与预览使用同一份规范化内容。
export function normalizeAssetStyle(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('全局风格格式无效');
  const medium = value.medium ?? 'unset';
  if (!ASSET_STYLE_PRESETS.some(item => item.id === medium)) throw new Error('请选择有效的画风');
  const text = (key, max) => {
    const raw = value[key] ?? '';
    if (typeof raw !== 'string') throw new Error('全局风格字段必须是文字');
    const result = raw.replace(/\r\n?/g, '\n').trim();
    if (result.length > max) throw new Error(`全局风格字段超出 ${max} 字限制`);
    return result;
  };
  return { medium, world: text('world', 1200), visual: text('visual', 2000), avoid: text('avoid', 1200) };
}

export function isAssetStyleConfigured(value) {
  const style = normalizeAssetStyle(value);
  return style.medium !== 'unset' && (style.medium !== 'custom' || Boolean(style.visual));
}

export function composeAssetStyle(value) {
  const style = normalizeAssetStyle(value);
  if (!isAssetStyleConfigured(style)) return '项目尚未确定全局画风。只描述剧本明确的可见事实，不擅自指定写实、电影、动画等画风。';
  const preset = ASSET_STYLE_PRESETS.find(item => item.id === style.medium);
  return [
    `画风：${preset.label}。${preset.direction}`,
    style.world && `剧情时代与世界观：${style.world}`,
    style.visual && `统一美术细节：${style.visual}`,
    style.avoid && `禁用元素：${style.avoid}`,
    '所有角色、道具、场景统一遵循以上美术方向。风格只控制视觉表达；资产描述及剧本明确的身份、时代、服装、材质、颜色和空间事实优先，冲突处必须保留事实。',
    '单项旧提示词中的画风、渲染、色调和时代建议不得覆盖项目方向；保持资产专属的造型与场景事实，不复制其他资产的服装或环境。',
  ].filter(Boolean).join('\n');
}

// 仅过滤独立的通用美术短语，避免误删「衣服上的动画图案」等资产事实。
// 不改写已保存的原文；任意复杂冲突仍通过事实优先级和生成前预览核对。
const GENERIC_STYLE_HINT = /^(?:cinematic(?: portrait| style| lighting| concept art)?|photo[- ]?realistic(?: style| rendering| portrait)?|hyper[- ]?realistic|ultra[- ]?realistic|realistic(?: style| photo| rendering| skin texture)?|film still|moody lighting|anime(?: style| art)?|(?:2d|3d)(?: animation| render| rendering| anime| style)?|cartoon(?: style)?|low[- ]poly(?: style)?|watercolor(?: style| painting)?|ink painting|oil painting|写实电影美术概念图|电影级自然光|电影感|写实风格|二维动画风格|三维动画风格|水墨风格)$/i;
export function assetPromptContent(value) {
  const removed = [];
  const lines = [];
  for (const line of (value ?? '').split(/\r?\n/)) {
    const kept = [];
    for (const part of line.split(/[,，;；]+/)) {
      const text = part.trim();
      if (!text) continue;
      if (GENERIC_STYLE_HINT.test(text)) removed.push(text);
      else kept.push(text);
    }
    if (kept.length) lines.push(kept.join(', '));
  }
  return { text: lines.join('\n'), removed };
}
