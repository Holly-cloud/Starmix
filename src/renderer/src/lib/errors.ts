/**
 * 主进程抛的错到了渲染进程会被 Electron 包一层：
 *   "Error invoking remote method 'screenplay:convert': Error: 真正的说明"
 * 界面上只该看真正那句话，不然用户看到的第一眼是技术噪音。
 */
export function messageOf(cause: unknown): string {
  let text = cause instanceof Error ? cause.message : String(cause);
  // 一层不够就再剥一层（嵌套 invoke 时见过两层）
  for (let i = 0; i < 3; i += 1) {
    const next = text
      .replace(/^Error invoking remote method '[^']*':\s*/, '')
      .replace(/^(?:Uncaught )?Error:\s*/, '')
      .trim();
    if (next === text) break;
    text = next;
  }
  return text || '未知错误';
}
