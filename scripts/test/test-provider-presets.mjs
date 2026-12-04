// 服务预设的纯数据测试：字段能过保存校验、模型在能力表里登记、地址与文档一致。
// 用法：node scripts/test/test-provider-presets.mjs

import {
  PROVIDER_PRESETS,
  presetById,
  presetInUse,
  presetOfProvider,
  presetsOf,
} from '../../src/platform/config/provider-presets.mjs';
import { videoModelOf } from '../../src/platform/video/models.mjs';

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

console.log('provider-presets');

check('预设 id 不重复', () => {
  const ids = PROVIDER_PRESETS.map((item) => item.id);
  eq(new Set(ids).size, ids.length, 'id 数量应等于预设数量');
});

check('每条预设都能过保存时的字段校验', () => {
  for (const preset of PROVIDER_PRESETS) {
    assert(['llm', 'image', 'video'].includes(preset.kind), `${preset.id} 的类型不合法`);
    assert(preset.name.trim().length > 0 && preset.name.length <= 40, `${preset.id} 的名称长度应在 1–40 字`);
    assert(preset.model.trim().length > 0 && preset.model.length <= 120, `${preset.id} 的模型名长度应在 1–120 字`);
    assert(/^https?:\/\/[^\s/]+/i.test(preset.baseUrl), `${preset.id} 的接口地址不合法`);
    assert(!preset.baseUrl.endsWith('/'), `${preset.id} 的接口地址不应带尾斜杠`);
    assert(preset.summary.trim().length > 0, `${preset.id} 缺一行说明`);
  }
});

check('视频预设指向已登记的模型，且不覆盖能力档位', () => {
  const videos = presetsOf('video');
  assert(videos.length > 0, '至少应有一条视频预设');
  for (const preset of videos) {
    const registered = videoModelOf(preset.model);
    assert(registered, `「${preset.model}」没有在能力表登记`);
    eq(registered.id, preset.model, `能力表命中的应是 ${preset.model}`);
    assert(
      preset.params.videoBackend !== null && registered.backends.includes(preset.params.videoBackend),
      `「${preset.model}」的生成方式应与能力表的后端归属一致`,
    );
    eq(preset.params.videoMaxSeconds, null, '秒数应交给能力表，不写进预设');
    eq(preset.params.comfySshHost, null, '线上模型不应带 ComfyUI 地址');
  }
});

check('GPT Image 2.6 预设指向图像服务与 Grsai 全球节点', () => {
  const preset = presetById('grsai-gpt-image-2-6');
  assert(preset, '缺少 grsai-gpt-image-2-6');
  eq(preset.kind, 'image', '服务类型');
  eq(preset.baseUrl, 'https://grsaiapi.com', '接口地址');
  eq(preset.model, 'gpt-image-2.6', '模型名称');
  eq(preset.name, 'Grsai GPT Image 2.6', '默认名称');
  for (const key of ['temperature', 'maxTokens', 'timeoutMs', 'videoMaxSeconds', 'videoBackend', 'comfySshHost']) {
    eq(preset.params[key], null, `${key} 应留空`);
  }
});

check('grsai 预设用文档里的全球节点', () => {
  const preset = presetById('grsai-minimax-h3');
  assert(preset, '缺少 grsai-minimax-h3');
  eq(preset.baseUrl, 'https://grsaiapi.com', '接口地址');
  eq(preset.model, 'minimax-h3', '模型名称');
  eq(preset.kind, 'video', '服务类型');
});

check('shenmeai 预设：域名、满血型号与 New API 后端', () => {
  const preset = presetById('shenmeai-sd25-720p');
  assert(preset, '缺少 shenmeai-sd25-720p');
  eq(preset.kind, 'video', '服务类型');
  // 文档的 API BASE 是 /v1，预设只存域名，由后端拼 /v1/videos
  eq(preset.baseUrl, 'https://shenmeai.vip', '接口地址只存域名');
  eq(preset.model, '【满血】SD-2.5-720p', '模型名称必须与接口里的一字不差');
  eq(preset.params.videoBackend, 'newapi', '生成方式是 New API 视频任务');
  eq(preset.params.videoMaxSeconds, null, '秒数交给能力表');
});

check('DeepSeek 预设用官方地址，参数留给任务默认', () => {
  const preset = presetById('deepseek-flash');
  assert(preset, '缺少 deepseek-flash');
  eq(preset.kind, 'llm', '服务类型');
  eq(preset.baseUrl, 'https://api.deepseek.com', '接口地址');
  eq(preset.model, 'deepseek-flash', '模型名称');
  eq(preset.name, 'DeepSeek Flash', '默认名称');
  assert(preset.summary.includes('支持看图'), '摘要应说明支持看图');
  for (const key of ['temperature', 'maxTokens', 'timeoutMs', 'videoMaxSeconds', 'videoBackend', 'comfySshHost']) {
    eq(preset.params[key], null, `${key} 应留空`);
  }
});

check('按类型取预设', () => {
  eq(presetsOf('video').length, PROVIDER_PRESETS.filter((item) => item.kind === 'video').length, '视频预设数量');
  eq(presetsOf('llm').length, 1, '语言模型只有 DeepSeek Flash 一条');
  eq(presetsOf('image').length, 1, '图像模型只有 GPT Image 2.6 一条');
});

check('按 id 取预设，未知 id 返回 null', () => {
  eq(presetById('grsai-minimax-h3')?.id, 'grsai-minimax-h3', '能按 id 命中');
  eq(presetById('不存在'), null, '未知 id');
  eq(presetById(null), null, '空 id');
  eq(presetById('  '), null, '空白 id');
});

check('由预设添加的服务能认出预设来源', () => {
  eq(
    presetOfProvider({ baseUrl: 'https://api.deepseek.com/', model: 'deepseek-flash' })?.id,
    'deepseek-flash',
    '尾斜杠不同也应认出 DeepSeek 预设',
  );
  eq(presetOfProvider({ baseUrl: 'http://127.0.0.1:19998', model: 'mock' }), null, '手动配置没有来源预设');
});

check('判断「已添加」：同地址同模型才算', () => {
  const preset = presetById('grsai-minimax-h3');
  assert(
    presetInUse(preset, [{ baseUrl: 'https://grsaiapi.com/', model: 'minimax-h3' }]),
    '尾斜杠不同也应视为同一条服务',
  );
  assert(
    !presetInUse(preset, [{ baseUrl: 'https://grsaiapi.com', model: 'some-video-v9' }]),
    '模型不同不算已添加',
  );
  assert(!presetInUse(preset, []), '没有服务时不算已添加');
});

if (failures.length) {
  console.error(`\n${failures.length} 项没过：${failures.join('、')}`);
  process.exit(1);
}
console.log(`\n${pass} 项通过`);
