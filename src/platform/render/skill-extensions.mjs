// 技能专项资料清单：解析、校验、按选择取正文。
//
// extensions.json 只做「元数据 + 正文」的平铺清单，不引入子目录：
//   { version, extensions: [{ id, label, kind, group, hint?, parentId?, body }] }
// 默认一条都不加载；只有显式选中的题材与模块才会进入提示词。

const KINDS = new Set(['genre', 'module']);
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const MAX_BODY_CHARS = 60000;

export function parseExtensionCatalog(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('extensions.json 不是合法 JSON');
  }
  const list = Array.isArray(parsed?.extensions) ? parsed.extensions : null;
  if (!list) throw new Error('extensions.json 缺少 extensions 数组');

  const seen = new Set();
  const items = list.map((raw) => {
    const id = String(raw?.id ?? '').trim();
    const label = String(raw?.label ?? '').trim();
    const kind = raw?.kind;
    const group = String(raw?.group ?? '').trim() || '其他';
    const hint = String(raw?.hint ?? '').trim();
    const body = String(raw?.body ?? '').trim();
    if (!ID_PATTERN.test(id)) throw new Error(`拓展 id 不合法：${id || '(空)'}`);
    if (!label) throw new Error(`拓展 ${id} 缺少 label`);
    if (!KINDS.has(kind)) throw new Error(`拓展 ${id} 的 kind 不合法`);
    if (seen.has(id)) throw new Error(`拓展 id 重复：${id}`);
    if (!body) throw new Error(`拓展 ${id} 缺少正文`);
    if (Array.from(body).length > MAX_BODY_CHARS) throw new Error(`拓展 ${id} 正文过长`);
    seen.add(id);
    return {
      id,
      label,
      kind,
      group,
      hint,
      parentId: raw?.parentId ? String(raw.parentId) : null,
      body,
    };
  });

  for (const item of items) {
    if (item.parentId && !items.some((entry) => entry.id === item.parentId)) {
      throw new Error(`拓展 ${item.id} 的 parentId 不存在：${item.parentId}`);
    }
  }
  return items;
}

/** 给界面只发元数据，不发正文 */
export function publicExtensions(items) {
  return items.map(({ body: _body, ...rest }) => rest);
}

/**
 * 按本次选择取正文。未知 id 直接报错；选中子模块时自动补上父模块。
 * 返回的 modules 按清单顺序去重，保证 prompt 稳定、版本可比。
 */
export function pickExtensions(items, selected = {}) {
  const genreId = selected?.genre ? String(selected.genre) : null;
  const genre = genreId ? items.find((item) => item.id === genreId && item.kind === 'genre') : null;
  if (genreId && !genre) throw new Error(`未知的题材：${genreId}`);

  const requested = Array.isArray(selected?.modules) ? selected.modules.map(String) : [];
  const chosen = [];
  for (const id of requested) {
    const item = items.find((entry) => entry.id === id && entry.kind === 'module');
    if (!item) throw new Error(`未知的表现模块：${id}`);
    if (!chosen.includes(item)) chosen.push(item);
  }
  const effective = [...chosen];
  for (const item of [...chosen]) {
    if (!item.parentId) continue;
    const parent = items.find((entry) => entry.id === item.parentId && entry.kind === 'module');
    if (!parent) throw new Error(`表现模块 ${item.id} 缺少父模块：${item.parentId}`);
    if (!effective.includes(parent)) effective.push(parent);
  }

  const modules = items.filter((item) => item.kind === 'module' && chosen.includes(item));
  const effectiveModules = items.filter((item) => item.kind === 'module' && effective.includes(item));
  const picked = [...(genre ? [genre] : []), ...effectiveModules];
  const text = picked
    .map((item) => `## ${item.kind === 'genre' ? '题材' : '表现模块'}：${item.label}\n\n${item.body}`)
    .join('\n\n---\n\n');

  return {
    genre: genre?.id ?? null,
    modules: modules.map((item) => item.id),
    effectiveModules: effectiveModules.map((item) => item.id),
    items: picked,
    text,
  };
}
