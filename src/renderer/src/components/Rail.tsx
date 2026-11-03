import type { JSX } from 'react';
import type { ProjectSummary } from '../../../shared/contract';

export type RailPage = 'home' | 'script' | 'assets' | 'shots' | 'canvas' | 'tasks' | 'settings';

interface RailProps {
  project: ProjectSummary | null;
  episodeCount: number;
  page: RailPage;
  collapsed: boolean;
  onNavigate: (page: RailPage) => void;
  onToggle: () => void;
}

/** 图标用线性描边，和品牌标的细线风格一致；不引图标库，省一个依赖 */
const ICONS: Record<string, JSX.Element> = {
  home: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />
    </svg>
  ),
  assets: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.6" />
      <path d="M4 17l4.5-4.5 3.5 3.5 3-2.5 5 4.5" />
    </svg>
  ),
  tasks: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M4 6.5h2.2l1.3 2M7.5 8.5h9.2l-1.6 8H8.4z" />
      <path d="M9.4 12.2l1.6 1.6 3.2-3.4" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M18 6l-1.4 1.4M7.4 16.6 6 18" />
    </svg>
  ),
  expand: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  ),
  collapse: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  ),
};

const NAV_ITEMS: Array<{ label: string; page: RailPage }> = [
  { label: '首页', page: 'home' },
  { label: '素材库', page: 'assets' },
  { label: '任务', page: 'tasks' },
];

function isCurrent(itemPage: RailPage, page: RailPage): boolean {
  if (itemPage === page) return true;
  // 剧本与分镜、成片属于「首页」这条主线，停在它们上面时首页仍是当前位置
  return itemPage === 'home' && (page === 'script' || page === 'shots' || page === 'canvas');
}

function iconOf(page: RailPage): JSX.Element {
  if (page === 'settings') return ICONS.settings;
  if (page === 'tasks') return ICONS.tasks;
  if (page === 'assets') return ICONS.assets;
  return ICONS.home;
}

export function Rail({
  project,
  episodeCount,
  page,
  collapsed,
  onNavigate,
  onToggle,
}: RailProps): JSX.Element {
  if (collapsed) {
    return (
      <aside className="rail rail--closed">
        <button
          type="button"
          className="rail__iconbtn"
          title="展开侧栏"
          aria-label="展开侧栏"
          onClick={onToggle}
        >
          {ICONS.expand}
        </button>

        <nav className="rail__icons" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.label}
              type="button"
              className={`rail__iconbtn${isCurrent(item.page, page) ? ' rail__iconbtn--current' : ''}`}
              title={item.label}
              aria-label={item.label}
              onClick={() => onNavigate(item.page)}
            >
              {iconOf(item.page)}
            </button>
          ))}
        </nav>

        <div className="rail__spacer" />

        <button
          type="button"
          className={`rail__iconbtn${page === 'settings' ? ' rail__iconbtn--current' : ''}`}
          title="设置"
          aria-label="设置"
          onClick={() => onNavigate('settings')}
        >
          {ICONS.settings}
        </button>
      </aside>
    );
  }

  return (
    <aside className="rail">
      <div className="brand">
        <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 2.5 L18.6 12.2 L28.5 14.4 L18.6 16.9 L16 26.8 L13.4 16.9 L3.5 14.4 L13.4 12.2 Z" fill="#A64B2A" />
          <circle cx="25.5" cy="24.5" r="2.1" fill="none" stroke="#A64B2A" strokeWidth="1.2" />
        </svg>
        <div>
          <div className="brand__name">织星 Starmix</div>
          <div className="brand__sub">短剧生产工作台</div>
        </div>
        <button
          type="button"
          className="rail__toggle"
          title="收起侧栏"
          aria-label="收起侧栏"
          onClick={onToggle}
        >
          {ICONS.collapse}
        </button>
      </div>

      <div className="rail__block">
        <div className="rail__label">项目</div>
        <div className="rail__project">{project?.name ?? '未选择'}</div>
        <div className="rail__count">{episodeCount} 集</div>
      </div>

      <nav className="rail__nav" aria-label="主导航">
        <div className="rail__label">导航</div>
        {NAV_ITEMS.map((item) => {
          const current = isCurrent(item.page, page);
          return (
            <button
              key={item.label}
              type="button"
              className={`navitem${current ? ' navitem--current' : ''}`}
              onClick={() => onNavigate(item.page)}
            >
              <span className="navitem__icon">{iconOf(item.page)}</span>
              <span className="navitem__text">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="rail__spacer" />

      <div className="rail__foot">
        <button
          type="button"
          className={`navitem${page === 'settings' ? ' navitem--current' : ''}`}
          onClick={() => onNavigate('settings')}
        >
          <span className="navitem__icon">{ICONS.settings}</span>
          <span className="navitem__text">设置</span>
        </button>
      </div>
    </aside>
  );
}
