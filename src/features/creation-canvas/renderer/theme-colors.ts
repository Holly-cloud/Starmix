// 画布 JS 侧的少量颜色：React Flow 的 props 拿不到 CSS 变量，只能按解析后的主题给值。
// 新增画布颜色一律放这里，不要在组件里写十六进制。

import { useEffect, useState } from 'react';

export type ResolvedTheme = 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';

/** 解析后的主题；主进程 nativeTheme.themeSource 变化时，matchMedia 会跟着触发 */
export function useResolvedTheme(): ResolvedTheme {
  const [theme, setTheme] = useState<ResolvedTheme>(() =>
    window.matchMedia(QUERY).matches ? 'dark' : 'light',
  );

  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = (): void => setTheme(media.matches ? 'dark' : 'light');
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return theme;
}

export interface CanvasColors {
  /** 节点类型色，与 theme.css 的 --kind-* 对齐 */
  minimap: Record<string, string>;
  minimapFallback: string;
  connection: string;
  dots: string;
  minimapMask: string;
}

const COLORS: Record<ResolvedTheme, CanvasColors> = {
  light: {
    minimap: {
      image: '#2f7a58',
      video: '#7a4fa0',
      asset_image: '#8a5a2b',
      local_image: '#3f6f96',
    },
    minimapFallback: '#665e6e',
    connection: '#8a5a2b',
    dots: '#d9d2dd',
    minimapMask: 'rgba(247, 244, 248, 0.72)',
  },
  dark: {
    minimap: {
      image: '#7fb79b',
      video: '#a77cc4',
      asset_image: '#c69a6a',
      local_image: '#6ea0c8',
    },
    minimapFallback: '#8b8391',
    connection: '#c69a6a',
    dots: '#2a252d',
    minimapMask: 'rgba(20, 18, 22, 0.72)',
  },
};

export function canvasColors(theme: ResolvedTheme): CanvasColors {
  return COLORS[theme];
}
