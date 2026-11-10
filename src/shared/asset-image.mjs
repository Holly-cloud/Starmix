import { composeAssetStyle, assetPromptContent } from './asset-style.mjs';

export const CHARACTER_IMAGE_MODES = ['sheet', 'portrait', 'group'];

export function assetImageAspectRatio(type, mode = 'sheet') {
  if (type === 'character') return mode === 'portrait' ? '3:4' : '16:9';
  return type === 'prop' || type === 'scene' ? '16:9' : '1:1';
}

export function assetImageRole(type, mode = 'sheet') {
  if (type === 'character') {
    if (mode === 'portrait') return 'front';
    return mode === 'group' ? 'group' : 'sheet';
  }
  if (type === 'prop') return 'prop';
  if (type === 'scene') return 'scene';
  return 'other';
}

export function buildAssetImagePrompt(type, name, description, genPrompt, mode = 'sheet', projectStyle = {}) {
  const content = assetPromptContent(genPrompt).text;
  const body = `【资产事实】${description.trim()}${content ? `。\n【单项视觉设定（已保存，剧情事实与全局风格优先）】${content}` : ''}`;
  const style = `\n【项目全局风格（统一执行）】\n${composeAssetStyle(projectStyle)}\n画面清晰、结构可辨；不要额外标题、说明文字、水印、边框；保留描述明确要求的物件原有文字或标记。除角色设定板规定的分区视图外，不要拼贴。`;

  if (type === 'character' && mode === 'group') {
    return `角色群像图：${name}。${body}。16:9 横向群体定妆图，按描述呈现同一群体的多名角色，统一身份、服装、时代与所属关系；人物站位错落，轮廓和服装仍然清晰可辨，保留群体内部的个体差异，不把所有人画成同一张脸。简洁纯色背景，不添加描述未出现的角色、服饰或关键道具。${style}`;
  }
  if (type === 'character' && mode === 'portrait') {
    return `角色定妆照：${name}。${body}。单人正面半身像，中性表情，简洁纯色背景，准确呈现服装和身份特征。${style}`;
  }
  if (type === 'character') {
    return `角色设定板：${name}。${body}。16:9 横向三视图设定板，左侧为无头全身微侧正面视图，中央为正面头肩肖像，右侧为完整背面全身视图；三个视图是同一角色、同一基础出场身份、同一套服装与配饰，身材比例、发型和服装细节严格一致。非人角色按其物种结构呈现对应的全身前视与背视，保持身份和造型一致。简洁浅灰纯色背景，视图清晰分区，完整呈现造型。${style}`;
  }
  if (type === 'prop') {
    return `道具设计图：${name}。${body}。16:9 横向单件道具图，完整物件居中展示，轮廓清晰，留出边缘空间；白色或浅灰色隔离背景。清楚呈现形制结构、材质、颜色、磨损、使用痕迹、文字或标记、封口与边角细节，并让尺度容易判断。严格遵守描述中的时代、世界观、地域、阶层与生产水平，不添加描述未支持的关键结构或文字。${style}`;
  }
  if (type === 'scene') {
    return `场景概念图：${name}。${body}。16:9 横向宽幅空间全景，无人物、无动物，作为可供演员走位和表演的场景。清楚交代入口与出口、主要表演区域、空间纵深、前中后景层次、遮挡关系、陈设、墙地面材质、光线方向与时段天气。严格保持描述中的空间布局、时代和世界观，不让装饰风格改写场景事实。${style}`;
  }
  return `${name}。${body}。${style}`;
}
