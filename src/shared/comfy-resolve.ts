// 把连线后面的真实数值挖出来。
//
// 为什么需要这个：
//   工作流里的参数常常不是直接写死的，而是穿过一层「开关」才生效。
//   比如 MiniMax 那份工作流：采样步数不是填在采样器上的，而是
//   「开启 Lightning LoRA 就用 8 步，否则用 20 步」——
//   开关当前是开的，所以实际步数是 8。
//
//   只看字面量会得出「步数 = 20」这种错误结论，用户照着调就调错了。
//
// 这里只做两件事：
//   1. 判断某个节点的第 N 个输出是几（按节点类型认，不猜）
//   2. 顺着连线往回找，直到落到一个字面量上
//
// 认不出来的节点类型就返回 undefined，界面上就不显示这一项，
// 也不猜一个看起来合理的值。

import type { ApiWorkflow } from './comfyui-workflow';

/** 连线值的样子：[源节点 id, 源输出序号] */
type Link = [string, number];

/** 这个值是不是连线 */
function isLink(value: unknown): value is Link {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
}

/**
 * 某个节点的第 index 个输出，实际值是什么。
 *
 * 只认几种能确定的节点类型：
 *   - PrimitiveFloat / PrimitiveInt / PrimitiveBoolean / PrimitiveString：输出就是 value
 *   - ComfySwitchNode：按开关选 on_true 还是 on_false
 *   - KSamplerSelect / BasicScheduler 这类：输出无法对应到具体字段，不认
 */
function outputValue(api: ApiWorkflow, nodeId: string, index: number): unknown {
  const node = api[nodeId];
  if (!node) return undefined;
  const inputs = node.inputs ?? {};

  if (/^Primitive(Float|Int|Boolean|String)$/.test(node.class_type)) {
    return index === 0 ? inputs['value'] : undefined;
  }

  if (/ComfySwitchNode/.test(node.class_type)) {
    // 开关节点第 0 个输出 = 选中的那一路
    if (index !== 0) return undefined;

    // 开关本身也可能是连线（接到一个布尔节点上），要再往回追一层
    const rawSwitch = inputs['switch'];
    const switchValue = isLink(rawSwitch)
      ? outputValue(api, rawSwitch[0], rawSwitch[1])
      : rawSwitch;
    if (switchValue !== true && switchValue !== false) return undefined;

    const picked = switchValue ? inputs['on_true'] : inputs['on_false'];
    if (isLink(picked)) {
      const [srcId, srcIndex] = picked;
      return outputValue(api, srcId, srcIndex);
    }
    return picked;
  }

  return undefined;
}

/**
 * 某个节点的某个输入，实际生效的值是多少。
 *
 * 输入是字面量就直接返回；是连线就顺着往回找。
 * 找不到就返回 undefined。
 */
export function effectiveValue(api: ApiWorkflow, nodeId: string, field: string): unknown {
  const node = api[nodeId];
  if (!node) return undefined;
  const raw = (node.inputs ?? {})[field];

  if (!isLink(raw)) return raw;

  const [srcId, srcIndex] = raw;
  return outputValue(api, srcId, srcIndex);
}

/**
 * 找出所有「某个字段实际生效的值」。
 *
 * @param fieldPattern 字段名要匹配的样子，比如 /^steps$/
 * @returns 节点 id 与实际值的列表（按节点在流程里的出现顺序）
 */
export function effectiveValuesByField(
  api: ApiWorkflow,
  fieldPattern: RegExp,
): Array<{ nodeId: string; value: unknown }> {
  const out: Array<{ nodeId: string; value: unknown }> = [];
  for (const [nodeId, node] of Object.entries(api)) {
    for (const field of Object.keys(node.inputs ?? {})) {
      if (!fieldPattern.test(field)) continue;
      const value = effectiveValue(api, nodeId, field);
      if (value === undefined) continue;
      out.push({ nodeId, value });
    }
  }
  return out;
}

/**
 * 按节点标题找一个设置的实际值。
 *
 * 有些工作流把步数写在 `Int (Steps)` 这种节点的 `value` 里，
 * 字段名只是无意义的 `value`，只能靠标题认。
 */
export function effectiveValueByTitle(
  api: ApiWorkflow,
  titlePattern: RegExp,
  field = 'value',
): unknown {
  for (const [nodeId, node] of Object.entries(api)) {
    const title = node._meta?.title ?? '';
    if (!titlePattern.test(title)) continue;
    const value = effectiveValue(api, nodeId, field);
    if (value !== undefined) return value;
  }
  return undefined;
}
