#!/usr/bin/env node
/**
 * 生成内置工作流：ComfyUI 桌面版导出的 UI 格式 → Starmix 提交用的 API 格式。
 *
 * 为什么要这一步：/prompt 只吃 API 格式，而桌面版保存的是 UI 格式
 * （nodes/links 数组 + definitions.subgraphs 子图）。转换规则全在
 * `src/platform/comfy/comfy-ui-to-api.ts`，这里只负责调用与清理。
 *
 * 转换之后还要剪三处——桌面文件里带着作者自己调试用的零件，
 * 留着会被 ComfyUI 拒（不是「无害的孤岛」）：
 *   1) MarkdownNote 注释节点：不在 object_info 里，提交即被拒。
 *   2) 尺寸预览那一对（ImageScaleToTotalPixels + GetImageSize）：
 *      上游没接线，ImageScaleToTotalPixels 缺必需输入 image，整份 400。
 *      注意 GetImageSize 自己就是「无引用根」，所以剪枝根只能是真正的输出节点
 *      （SaveVideo/SaveImage/…），不能拿「所有无引用节点」当根。
 *   3) LoadImage 的 upload 是前端专用 widget，不在 object_info 里。
 *
 * 用法：
 *   node scripts/tools/build-h3-workflow.mjs            用 design/comfy/ 里的原始文件
 *   node scripts/tools/build-h3-workflow.mjs <源文件>    换一份桌面导出的 JSON
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE = process.argv[2] ?? path.join(ROOT, 'design/comfy/minimax_h3_i2v.ui.json');
const TARGET = path.join(ROOT, 'resources/comfy-workflows/minimax_h3_i2v.json');

/** 真正的产出节点；剪枝只从这里往回走 */
const OUTPUT_NODE = /^(SaveVideo|SaveImage|PreviewImage|VideoCombine|VHS_)/;

/** 文件里带的注释节点，ComfyUI 不认 */
const NOTE_NODE = /^(MarkdownNote|Note)$/;

/** 把转换器打包进内存再 import：项目里没有 tsx，跑 .ts 只能这样 */
async function loadConverter() {
  const entry = '\0h3-ui-to-api';
  const bundle = await rolldown({
    input: entry,
    platform: 'node',
    logLevel: 'silent',
    plugins: [
      {
        name: 'h3-converter',
        resolveId(id) {
          if (id === entry) return id;
        },
        load(id) {
          if (id !== entry) return;
          const file = path.join(ROOT, 'src/platform/comfy/comfy-ui-to-api.ts');
          return `export * from ${JSON.stringify(file)};`;
        },
      },
    ],
  });
  const { output } = await bundle.generate({ format: 'esm' });
  const code = output[0].code;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** 被别的节点引用过的 id（连线值是 [节点id, 输出口]） */
function referencedIds(api) {
  const used = new Set();
  for (const node of Object.values(api)) {
    for (const value of Object.values(node.inputs ?? {})) {
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string') used.add(value[0]);
    }
  }
  return used;
}

/** 从输出节点反向遍历，留下真正会执行到的节点 */
function pruneToOutputs(api) {
  const used = referencedIds(api);
  const roots = Object.entries(api)
    .filter(([id, node]) => OUTPUT_NODE.test(node.class_type) && !used.has(id))
    .map(([id]) => id);
  if (!roots.length) throw new Error('没找到输出节点（SaveVideo/SaveImage/…），无法判断哪些节点该留');

  const keep = new Set();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop();
    if (keep.has(id) || !api[id]) continue;
    keep.add(id);
    for (const value of Object.values(api[id].inputs ?? {})) {
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string') queue.push(value[0]);
    }
  }

  const removed = Object.keys(api).filter((id) => !keep.has(id));
  const next = {};
  for (const id of Object.keys(api)) if (keep.has(id)) next[id] = api[id];
  return { api: next, removed, roots };
}

async function main() {
  const { uiToApi } = await loadConverter();
  const ui = JSON.parse(readFileSync(SOURCE, 'utf8'));
  const { api: converted, warnings } = uiToApi(ui);
  for (const warning of warnings) console.warn(`  ! ${warning}`);

  // 注释节点先摘掉：它的输入值本来就不是工作流的一部分
  const api = {};
  for (const [id, node] of Object.entries(converted)) {
    if (NOTE_NODE.test(node.class_type)) continue;
    api[id] = node;
  }

  // LoadImage.upload 是前端 widget，不是 ComfyUI 的输入
  for (const node of Object.values(api)) {
    if (node.class_type === 'LoadImage' && 'upload' in node.inputs) delete node.inputs.upload;
  }

  const pruned = pruneToOutputs(api);
  if (pruned.removed.length) console.log(`  剪掉：${pruned.removed.join('、')}`);

  mkdirSync(path.dirname(TARGET), { recursive: true });
  writeFileSync(TARGET, `${JSON.stringify(pruned.api, null, 2)}\n`, 'utf8');
  console.log(`  ${Object.keys(pruned.api).length} 个节点 → ${path.relative(ROOT, TARGET)}`);
  console.log(`  输出节点：${pruned.roots.join('、')}`);
}

main().catch((cause) => {
  console.error(cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
});
