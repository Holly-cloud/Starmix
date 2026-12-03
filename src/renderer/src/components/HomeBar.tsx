import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ThemeMode } from '../../../platform/contract';
import { BrandMark } from './Rail';

const THEME_LABEL: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
};

const THEME_ORDER: ThemeMode[] = ['system', 'light', 'dark'];

/***
 * 首页轻顶栏：左侧品牌，右侧只有一个「更多」。
 * 刷新、工作台、任务、设置与外观都收进菜单，首页不再出现工作区顶栏。
 */
export function HomeBar({
  themeMode,
  busy,
  onRefresh,
  onOpenStudio,
  onOpenTasks,
  onOpenSettings,
  onChangeTheme,
}: {
  themeMode: ThemeMode;
  busy: boolean;
  onRefresh: () => void;
  onOpenStudio: () => void;
  onOpenTasks: () => void;
  onOpenSettings: () => void;
  onChangeTheme: (mode: ThemeMode) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;

    const onPointer = (event: PointerEvent): void => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };

    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const closeThen = (task: () => void): void => {
    setOpen(false);
    task();
  };

  return (
    <header className="homebar">
      <div className="homebar__brand">
        <BrandMark className="homebar__mark" />
        <span>织星 Starmix</span>
      </div>

      <div className="homebar__switch" ref={wrapRef}>
        <button
          ref={buttonRef}
          type="button"
          className="homebar__more"
          aria-haspopup="menu"
          aria-expanded={open}
          title="更多"
          onClick={() => setOpen((value) => !value)}
        >
          更多 <span className="homebar__caret" aria-hidden="true">▾</span>
        </button>

        {open && (
          <div className="homebar__menu" role="menu" aria-label="更多">
            <button
              type="button"
              role="menuitem"
              className="homebar__item"
              disabled={busy}
              onClick={() => closeThen(onRefresh)}
            >
              {busy ? '刷新中…' : '刷新列表'}
            </button>
            <button
              type="button"
              role="menuitem"
              className="homebar__item"
              onClick={() => closeThen(onOpenStudio)}
            >
              工作台
            </button>
            <button
              type="button"
              role="menuitem"
              className="homebar__item"
              onClick={() => closeThen(onOpenTasks)}
            >
              任务
            </button>
            <button
              type="button"
              role="menuitem"
              className="homebar__item"
              onClick={() => closeThen(onOpenSettings)}
            >
              设置
            </button>

            <div className="homebar__label">外观</div>
            {THEME_ORDER.map((mode) => (
              <button
                key={mode}
                type="button"
                role="menuitemradio"
                aria-checked={mode === themeMode}
                className={`homebar__item${mode === themeMode ? ' homebar__item--active' : ''}`}
                onClick={() => closeThen(() => onChangeTheme(mode))}
              >
                <span>{THEME_LABEL[mode]}</span>
                {mode === themeMode && (
                  <span className="homebar__check" aria-hidden="true">
                    ✓
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}
