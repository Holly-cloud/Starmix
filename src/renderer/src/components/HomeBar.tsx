import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ThemeMode } from '../../../platform/contract';
import { BrandMark } from './Rail';
import { ThemeMenu } from './ThemeMenu';

/***
 * 首页轻顶栏：左侧品牌，右侧设置、外观与「更多」。
 * 刷新、任务收进菜单；设置与深浅色切换常驻在顶栏。
 */
export function HomeBar({
  themeMode,
  busy,
  onRefresh,
  onOpenTasks,
  onOpenSettings,
  onChangeTheme,
}: {
  themeMode: ThemeMode;
  busy: boolean;
  onRefresh: () => void;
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

      <div className="homebar__actions">
        <button
          type="button"
          className="homebar__icon"
          aria-label="设置"
          title="设置"
          onClick={onOpenSettings}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3.2" />
            <path d="M19.4 15a1.6 1.6 0 0 0 .32 1.77l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-1 1.47V21a2 2 0 1 1-4 0v-.11a1.6 1.6 0 0 0-1.05-1.47 1.6 1.6 0 0 0-1.77.32l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.47-1H3a2 2 0 1 1 0-4h.11a1.6 1.6 0 0 0 1.47-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.6 1.6 0 0 0 1.77.32H9a1.6 1.6 0 0 0 1-1.47V3a2 2 0 1 1 4 0v.11a1.6 1.6 0 0 0 1 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.6 1.6 0 0 0-.32 1.77V9a1.6 1.6 0 0 0 1.47 1H21a2 2 0 1 1 0 4h-.11a1.6 1.6 0 0 0-1.49 1Z" />
          </svg>
        </button>

        <ThemeMenu mode={themeMode} onChange={onChangeTheme} />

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
                onClick={() => closeThen(onOpenTasks)}
              >
                任务
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
