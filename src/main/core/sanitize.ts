// 报错信息里可能带回显的密钥，任何要显示或记录的文字都过这里。
//
// 单独成文件而不是放在 providers.ts：
// providers.ts 要引用视频后端注册表，后端又要用这个函数，
// 放在一起会形成 providers → registry → backend → providers 的循环依赖。

export function sanitize(text: string, apiKey: string): string {
  let out = text;
  if (apiKey) out = out.split(apiKey).join('***');
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***');
  return out.length > 240 ? `${out.slice(0, 240)}…` : out;
}
