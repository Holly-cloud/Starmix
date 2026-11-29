// 技能段落库的解析：按 `## 键名` 切段。
// 放在 platform/render：技能装载与自检共用，不归属任何业务域。

/**
 * 按 `## 键名` 切段。键名只认小写字母、数字与连字符，避免把正文里的标题误当键。
 * 同名段落取第一次出现的那个。
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseModeSections(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const sections = {};
  let key = null;
  let body = [];

  const flush = () => {
    if (!key) return;
    const value = body.join('\n').trim();
    if (!(key in sections)) sections[key] = value;
    key = null;
    body = [];
  };

  for (const line of source.split('\n')) {
    const heading = line.match(/^##\s+([a-z][a-z0-9-]*)\s*$/);
    if (heading) {
      flush();
      key = heading[1];
      continue;
    }
    // 一级标题是文件说明，不属于任何模式段
    if (/^#\s+/.test(line)) {
      flush();
      continue;
    }
    if (key) body.push(line);
  }
  flush();
  return sections;
}
