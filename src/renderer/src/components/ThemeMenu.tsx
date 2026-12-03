import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ThemeMode } from '../../../platform/contract';

const LABEL: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
};

const ORDER: ThemeMode[] = ['system', 'light', 'dark'];

function ThemeIcon({ mode }: { mode: ThemeMode }): JSX.Element {
  if (mode === 'light') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" />
      </svg>
    );
  }
  if (mode === 'dark') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M20 14.6A8.6 8.6 0 0 1 9.4 4a8.6 8.6 0 1 0 10.6 10.6Z" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M9 20h6M12 16.5V20" />
    </svg>
  );
}

/** 顶栏外观入口：一个按钮 + 三选一菜单；切换后主进程负责让两个窗口同时生效 */
export function ThemeMenu({
  mode,
  onChange,
}: {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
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

  const pick = (next: ThemeMode): void => {
    setOpen(false);
    if (next !== mode) onChange(next);
  };

  return (
    <div className="theme-switch" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="themebtn"
        aria-label={`外观：${LABEL[mode]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`外观：${LABEL[mode]}`}
        onClick={() => setOpen((value) => !value)}
      >
        <ThemeIcon mode={mode} />
      </button>

      {open && (
        <div className="thememenu" role="menu" aria-label="外观">
          {ORDER.map((item) => (
            <button
              key={item}
              type="button"
              role="menuitemradio"
              aria-checked={item === mode}
              className={`thememenu__item${item === mode ? ' thememenu__item--active' : ''}`}
              onClick={() => pick(item)}
            >
              <ThemeIcon mode={item} />
              <span>{LABEL[item]}</span>
              <span className="thememenu__check" aria-hidden="true">
                ✓
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
