// 内容指纹（content_hash）的唯一实现。
//
// 为什么必须只有这一处：标黄判定靠「派生行存的快照」与「当前值」逐字比对，
// 两边算法只要差一个空格，全库就会集体变黄。任何地方要算指纹，都必须调这里。
//
// 算法一旦上线不可更改（历史快照会全部失配），要改只能新增版本函数 + 全库重算。

import { createHash } from 'node:crypto';

/**
 * 正文指纹：NFKC 归一 → CRLF 归一为 LF → 逐行去行尾空白 → 首尾裁剪 → sha256 前 16 位。
 * 注意：全角转半角、去除行尾空白，是为了让「看起来一样」的文本得到同一个指纹。
 * @param {string} text
 * @returns {string} 'sha256-xxxxxxxxxxxxxxxx'
 */
export function hashText(text) {
  const normalized = String(text ?? '')
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/u, ''))
    .join('\n')
    .trim();
  return 'sha256-' + createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

/**
 * 结构化指纹：对字段做稳定排序后拼接再哈希，用于段落这类多字段对象。
 * @param {Record<string, unknown>} fields
 * @returns {string}
 */
export function hashFields(fields) {
  const keys = Object.keys(fields).sort();
  const payload = keys.map((k) => `${k}=${JSON.stringify(fields[k] ?? null)}`).join('\n');
  return hashText(payload);
}

/**
 * 资产版本指纹：覆盖描述与生图提示词。
 * 它是「图」与「镜头引用」共同的上游——任一处文字改动，都会让下游的旧快照失配。
 * @param {{ description: string, gen_prompt?: string | null }} version
 */
export function assetVersionHash(version) {
  return hashFields({ description: version.description, gen_prompt: version.gen_prompt ?? null });
}

/**
 * 段落指纹：覆盖段落元信息、全部镜头，以及镜头绑定的资产版本。
 *
 * 资产绑定必须计入：换了镜头里的角色/场景，生成结果就不同，旧视频必须标黄。
 * 早期版本漏了这一项，接线「镜」时补上——当前未上线，历史快照随首次保存重算。
 *
 * @param {object} segment
 * @param {Array<object>} shots
 * @param {Array<{ shot_seq: number, role: string, asset_version_id: string, asset_version_hash: string }>} [bindings]
 */
export function segmentHash(segment, shots, bindings = []) {
  return hashFields({
    title: segment.title,
    duration_target: segment.duration_target,
    // 模式进了指纹：换了表演模式，画页发出去的提示词就变了，旧视频必须标黄。
    // 未上线，历史快照随首次保存重算（同下面 bindings 的处理）。
    performance_mode: segment.performance_mode ?? 'normal',
    dialogue_mode: segment.dialogue_mode ?? 'locked',
    combat: Number(segment.combat ?? 0),
    carry_in: segment.carry_in ?? null,
    carry_out: segment.carry_out ?? null,
    shots: shots
      .slice()
      .sort((a, b) => a.seq - b.seq)
      .map((s) => [s.seq, s.duration_ms, s.shot_size, s.camera, s.lighting ?? null, s.mood ?? null, s.action, s.dialogue, s.sfx]),
    bindings: bindings
      .slice()
      .sort(
        (a, b) =>
          a.shot_seq - b.shot_seq ||
          String(a.role).localeCompare(String(b.role)) ||
          String(a.asset_version_id).localeCompare(String(b.asset_version_id)),
      )
      .map((b) => [b.shot_seq, b.role, b.asset_version_id, b.asset_version_hash]),
  });
}

/**
 * 资产名归一：用于查重与合并提示，不用于关联（关联一律走 id）。
 * @param {string} name
 * @returns {string}
 */
export function canonicalKey(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}
