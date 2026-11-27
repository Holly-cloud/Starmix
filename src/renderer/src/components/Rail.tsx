import type { JSX } from 'react';
import type { ProjectSummary } from '../../../platform/contract';

export type RailPage = 'home' | 'script' | 'assets' | 'shots' | 'canvas' | 'tasks' | 'studio' | 'settings';

interface RailProps {
  project: ProjectSummary | null;
  episodeCount: number;
  /** 有没有选中集。文图镜画四页都挂在某一集下面，没集时点不动。 */
  hasEpisode: boolean;
  hasProject: boolean;
  page: RailPage;
  collapsed: boolean;
  onNavigate: (page: RailPage) => void;
  onToggle: () => void;
  onOpenProjects: () => void;
  /** 创作画布在独立窗口打开，不是主窗口里的一页 */
  onOpenCreationCanvas: () => void;
}

/**
 * 导航图标：抽象几何。
 *
 * 每枚共用一套规矩，所以看起来是一个家族，而不是从图标库里各抓一个：
 * - 24 网格，内容区收在 4–20 之间，四周留呼吸位；
 * - 每枚只由两个构件组成：一个实心块 + 一根 2.0 的描边。
 *   实心块负责在 16px 里留住分量（纯线描在任务栏大小的界面上会发虚），
 *   描边负责交代结构。实心与描边的分量关系在各枚里保持一致；
 * - 只用直线与 45°/90°，圆角半径固定 1.4–2.2；
 * - 语义靠骨架保留：屋顶一道折线，图片是两层错开的方框，
 *   笔是一根斜杆加一枚笔尖，镜头是同心圆，播放是方框里的三角。
 */
const ICONS: Record<string, JSX.Element> = {
  home: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.8 11.2 12 3.8l8.2 7.4" />
      <rect x="6.8" y="12.6" width="10.4" height="7.6" rx="1.4" fill="currentColor" stroke="none" />
    </svg>
  ),
  /** 图：叠在一起的两张图片 */
  assets: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4.4" y="4.4" width="12" height="12" rx="2" />
      <rect x="8.4" y="8.4" width="11.2" height="11.2" rx="1.8" fill="currentColor" stroke="none" />
    </svg>
  ),
  /** 文：一张带折角的稿纸，纸上有一行字 */
  script: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13.4 4.6H5.6v14.8h12.8V9.6zM13.4 4.6v5h5" />
      <rect x="8.4" y="12.6" width="7.4" height="1.9" rx="0.95" fill="currentColor" stroke="none" />
    </svg>
  ),
  /** 镜：镜头 —— 同心圆 */
  shots: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7.4" />
      <circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none" />
    </svg>
  ),
  /** 画：画面里的播放键 */
  canvas: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="5.5" width="16" height="13" rx="2.2" />
      <path d="M10.2 9.6 15.2 12l-5 2.4Z" fill="currentColor" stroke="none" />
    </svg>
  ),
  creation: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.8" y="4.5" width="6.2" height="5.8" rx="1.2" />
      <rect x="14" y="13.5" width="6.2" height="5.8" rx="1.2" />
      <path d="M10 7.4h3.2a2 2 0 0 1 2 2v4.1" />
    </svg>
  ),
  tasks: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="5.8" width="16" height="3.4" rx="1.7" fill="currentColor" stroke="none" />
      <path d="M4 12.8h11.2" />
      <path d="M4 17.6h6.6" />
    </svg>
  ),
  studio: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="5" width="16" height="14" rx="2.2" />
      <rect x="5.8" y="6.8" width="3.6" height="10.4" rx="1" fill="currentColor" stroke="none" />
    </svg>
  ),
  settings: (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 8.6h16" />
      <circle cx="15.2" cy="8.6" r="2.6" fill="currentColor" stroke="none" />
      <path d="M4 15.4h16" />
      <circle cx="8.8" cy="15.4" r="2.6" fill="currentColor" stroke="none" />
    </svg>
  ),
  collapse: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  ),
};

/**
 * 四大入口：文 图 镜 画。
 *
 * 这四字是项目本来就有的说法（steps.ts 里四步就叫这四个名），
 * 对应剧本、资产、分镜、成片四页 —— 每一页都挂在某一集下面，
 * 所以没有选中集时这四枚点不动（见 App 的 navigate）。
 */
const MODULE_ITEMS: Array<{ label: string; page: RailPage; hint: string }> = [
  { label: '文', page: 'script', hint: '文 · 剧本' },
  { label: '图', page: 'assets', hint: '图 · 资产' },
  { label: '镜', page: 'shots', hint: '镜 · 分镜' },
  { label: '画', page: 'canvas', hint: '画 · 成片' },
];

type NavItem = { label: string; page: RailPage } | { label: string; action: 'creation' };

const NAV_ITEMS: NavItem[] = [
  { label: '创作画布', action: 'creation' },
  { label: '首页', page: 'home' },
  { label: '工作台', page: 'studio' },
];

function isCurrent(itemPage: RailPage, page: RailPage): boolean {
  return itemPage === page;
}

function iconOf(page: RailPage | 'creation'): JSX.Element {
  if (page === 'settings') return ICONS.settings;
  if (page === 'tasks') return ICONS.tasks;
  if (page === 'studio') return ICONS.studio;
  if (page === 'assets') return ICONS.assets;
  if (page === 'script') return ICONS.script;
  if (page === 'shots') return ICONS.shots;
  if (page === 'canvas') return ICONS.canvas;
  if (page === 'creation') return ICONS.creation;
  return ICONS.home;
}

/**
 * 侧栏只有一个 DOM 结构，展开与收起是同一棵树的两套样式。
 *
 * 之前是两棵树（collapsed 分支直接 return 另一份 JSX），宽度一变内容就被整段换掉，
 * 只能算「切换」，谈不上「收起」。现在文字靠宽度与透明度让位、图标留在原地，
 * 容器宽度做 240ms 的过渡，读起来才是抽屉合上。
 */
export function Rail({
  project,
  episodeCount,
  hasEpisode,
  hasProject,
  page,
  collapsed,
  onNavigate,
  onToggle,
  onOpenProjects,
  onOpenCreationCanvas,
}: RailProps): JSX.Element {
  return (
    <aside className={`rail${collapsed ? ' rail--closed' : ''}`}>
      <div className="brand">
        <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 2.5 L18.6 12.2 L28.5 14.4 L18.6 16.9 L16 26.8 L13.4 16.9 L3.5 14.4 L13.4 12.2 Z" fill="var(--accent)" />
          <circle cx="25.5" cy="24.5" r="2.1" fill="none" stroke="var(--accent)" strokeWidth="1.2" />
        </svg>
        <div className="brand__text">
          <div className="brand__name">织星 Starmix</div>
          <div className="brand__sub">短剧生产工作台</div>
        </div>
        <button
          type="button"
          className="rail__toggle"
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-expanded={!collapsed}
          onClick={onToggle}
        >
          {ICONS.collapse}
        </button>
      </div>

      <div className="rail__block">
        <div className="rail__label">项目</div>
        <button
          type="button"
          className="rail__projectbtn"
          onClick={onOpenProjects}
          title={project ? `${project.name} · 切换或新建项目` : '新建项目'}
        >
          <span className="rail__projmark">{project ? project.name.slice(0, 1) : '＋'}</span>
          <span className="rail__project">{project?.name ?? '新建项目'}</span>
          <span className="rail__count">{project ? `${episodeCount} 集` : ''}</span>
          <svg className="rail__projectchev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M8 10l4 4 4-4" />
          </svg>
        </button>
      </div>

      <nav className="rail__nav" aria-label="主导航">
        <div className="rail__label">生产</div>
        {MODULE_ITEMS.map((item) => {
          const current = isCurrent(item.page, page);
          return (
            <button
              key={item.page}
              type="button"
              className={`navitem${current ? ' navitem--current' : ''}`}
              data-page={item.page}
              title={item.hint}
              disabled={!hasEpisode}
              onClick={() => onNavigate(item.page)}
            >
              <span className="navitem__icon">{iconOf(item.page)}</span>
              <span className="navitem__text">{item.label}</span>
            </button>
          );
        })}

        <div className="rail__label rail__label--gap">导航</div>
        {NAV_ITEMS.map((item) => {
          const action = 'action' in item;
          const current = !action && isCurrent(item.page, page);
          return (
            <button
              key={item.label}
              type="button"
              className={`navitem${current ? ' navitem--current' : ''}`}
              data-page={action ? 'creation' : item.page}
              title={item.label}
              disabled={action && !hasProject}
              onClick={() => (action ? onOpenCreationCanvas() : onNavigate(item.page))}
            >
              <span className="navitem__icon">{iconOf(action ? 'creation' : item.page)}</span>
              <span className="navitem__text">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="rail__spacer" />

      <div className="rail__foot">
        <button
          type="button"
          className={`navitem${page === 'tasks' ? ' navitem--current' : ''}`}
          data-page="tasks"
          title="任务"
          onClick={() => onNavigate('tasks')}
        >
          <span className="navitem__icon">{ICONS.tasks}</span>
          <span className="navitem__text">任务</span>
        </button>

        <button
          type="button"
          className={`navitem${page === 'settings' ? ' navitem--current' : ''}`}
          data-page="settings"
          title="设置"
          onClick={() => onNavigate('settings')}
        >
          <span className="navitem__icon">{ICONS.settings}</span>
          <span className="navitem__text">设置</span>
        </button>
      </div>
    </aside>
  );
}
