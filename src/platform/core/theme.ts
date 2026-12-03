// 主题的应用层：把三档配置落到 Electron。
// 渲染进程的 CSS 由 prefers-color-scheme 自动跟随，这里只管原生主题与窗口底色。

import { BrowserWindow, nativeTheme } from 'electron';
import type { ThemeMode } from '../contract';

const BACKGROUND: Record<'light' | 'dark', string> = {
  light: '#f7f4f8',
  dark: '#141216',
};

export function themeBackground(): string {
  return nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light;
}

export function applyThemeSource(mode: ThemeMode): void {
  nativeTheme.themeSource = mode;
}

export function applyWindowBackgrounds(): void {
  const color = themeBackground();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.setBackgroundColor(color);
  }
}
