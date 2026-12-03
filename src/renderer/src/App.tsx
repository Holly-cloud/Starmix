import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  EpisodeSummary,
  ImportResult,
  ProjectCreateInput,
  ProjectSummary,
  SplitEngineId,
  ThemeMode,
} from '../../platform/contract';
import { Rail } from './components/Rail';
import type { RailPage } from './components/Rail';
import { ProjectsView } from '../../features/project/renderer/ProjectsView';
import { ScriptView } from '../../features/script/renderer/ScriptView';
import { AssetWorkspace } from '../../features/asset/renderer/AssetWorkspace';
import { SettingsView } from './views/SettingsView';
import { ShotsView } from '../../features/split/renderer/ShotsView';
import { ImportView } from '../../features/project/renderer/ImportView';
import { CanvasView } from '../../features/compose/renderer/CanvasView';
import { TasksView } from './views/TasksView';
import { StudioView } from './views/StudioView';
import { LlmStreamMonitor } from './components/LlmStreamMonitor';
import { ThemeMenu } from './components/ThemeMenu';
import { HomeBar } from './components/HomeBar';
import { messageOf } from './lib/errors';

type Route = RailPage | 'import';
type Page = RailPage;

export default function App(): JSX.Element {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [activeId, setActiveId] = useState('');
  const [route, setRoute] = useState<Route>(() => {
    const view = new URLSearchParams(window.location.search).get('view');
    return view === 'script' ||
      view === 'assets' ||
      view === 'shots' ||
      view === 'canvas' ||
      view === 'tasks' ||
      view === 'studio' ||
      view === 'settings' ||
      view === 'import'
      ? view
      : 'home';
  });
  const [returnTo, setReturnTo] = useState<Page>('home');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [shotsDirty, setShotsDirty] = useState(false);
  // 从任务页跳画页时指定看哪一段；平时为空，画页照旧落在第一段
  const [focusSegment, setFocusSegment] = useState<string | null>(null);
  const [focusDuration, setFocusDuration] = useState<number | null>(null);
  // 侧栏开合只由用户点收起按钮决定（2026-11-06 用户要求）。
  // 这里原来挂着一个「换页时按目标页决定开合」的 effect——回首页展开、进其他页收起，
  // 结果是每换一页侧栏自己动一次，想留着展开还得再点开。已经删掉。
  const [railOpen, setRailOpen] = useState(true);
  /** 顶栏外观按钮显示当前档位；真正生效由主进程 nativeTheme 完成 */
  const [themeMode, setThemeMode] = useState<ThemeMode>('system');
  /** 拆镜引擎是全局设置；顶栏常驻切换，只影响之后新建的拆镜任务 */
  const [splitEngine, setSplitEngine] = useState<SplitEngineId>('classic');

  const loadProjects = useCallback(async () => {
    setBusy(true);
    try {
      const list = await window.starmix.listProjects();
      setProjects(list);
      // 首页是项目列表，不再替用户挑一个「当前项目」：没有就空着，等他点卡片进去
      setProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : ''));
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    window.starmix
      .getConfig()
      .then((config) => {
        setThemeMode(config.appearance.theme);
        setSplitEngine(config.split.engine);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!projectId) {
      setEpisodes([]);
      return;
    }
    let cancelled = false;
    window.starmix
      .listEpisodes(projectId)
      .then((list) => {
        if (cancelled) return;
        setEpisodes(list);
        setActiveId((prev) => (list.some((e) => e.id === prev) ? prev : (list[0]?.id ?? '')));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(messageOf(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, tick]);

  const project = projects.find((item) => item.id === projectId) ?? null;
  const episode = episodes.find((item) => item.id === activeId) ?? null;
  // 导入是盖在主窗口上的浮层：底下继续显示进来之前那一页，不把内容区清空
  const page: Page = route === 'import' ? returnTo : route;
  // 首页不显示左侧栏与工作区顶栏，只留一条轻顶栏
  const isHome = page === 'home';

  const refresh = async (): Promise<void> => {
    await loadProjects();
    setTick((value) => value + 1);
  };

  // 提示只留一条：新提示顶掉旧的，同时取消旧计时器。
  // 不取消的话，上一次 5 秒的计时会把刚弹出来的新提示提前清掉。
  const notify = (text: string, ms = 4200): void => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = window.setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, ms);
  };

  const warnDirty = (): void => {
    notify('分镜有未保存修改，先保存或撤销', 3000);
  };

  /** 外观切换：先乐观更新按钮，失败再退回；主题本身由主进程切换 */
  const changeTheme = async (next: ThemeMode): Promise<void> => {
    const previous = themeMode;
    setThemeMode(next);
    try {
      const config = await window.starmix.saveAppearance({ theme: next });
      setThemeMode(config.appearance.theme);
    } catch (cause) {
      setThemeMode(previous);
      notify(messageOf(cause), 5000);
    }
  };

  /** 拆镜引擎切换：先乐观更新，失败退回；只写全局设置，不影响已启动的任务 */
  const changeSplitEngine = async (next: SplitEngineId): Promise<void> => {
    if (next === splitEngine) return;
    const previous = splitEngine;
    setSplitEngine(next);
    try {
      const settings = await window.starmix.setSplitEngine(next);
      setSplitEngine(settings.engine);
      notify(`拆镜引擎已切换为${settings.engine === 'novel' ? '小说引擎' : '剧本引擎'}`);
    } catch (cause) {
      setSplitEngine(previous);
      notify(messageOf(cause), 5000);
    }
  };

  /** 文图镜画四页都挂在某一集下面，没有选中集就进不去 */
  const MODULE_PAGES: RailPage[] = ['script', 'assets', 'shots', 'canvas'];

  const navigate = (next: RailPage): void => {
    if (route === 'shots' && shotsDirty && next !== 'shots') {
      warnDirty();
      return;
    }
    if (MODULE_PAGES.includes(next) && !activeId) {
      notify('先选一集，再进这一页', 3000);
      return;
    }
    setRoute(next);
  };

  /** 创作画布在独立的强制最大化窗口里打开，不再占用主窗口路由 */
  const openCreationCanvas = async (targetProjectId = projectId): Promise<void> => {
    if (!targetProjectId) {
      notify('先选择或新建一个项目', 3000);
      return;
    }
    try {
      await window.starmix.openCreationCanvasWindow(targetProjectId);
    } catch (cause) {
      notify(messageOf(cause), 5000);
    }
  };

  // 侧栏开合只由用户点收起按钮决定（2026-11-06 用户要求）。
  // 这里原来挂着一个「换页时按目标页决定开合」的 effect——回首页展开、进其他页收起，
  // 结果是每换一页侧栏自己动一次，想留着展开还得再点开。已经删掉。

  // 任务页点「去画页」：不只切集，还要落在那一档、选中那一段
  const openCanvasAt = (episodeId: string, segmentId: string, durationTarget: number | null): void => {
    setActiveId(episodeId);
    setFocusSegment(segmentId);
    setFocusDuration(durationTarget);
    setRoute('canvas');
  };

  // 任务页写入完成后直接去分镜页看结果，提示挂在 App 上，页面切走也不会丢
  const openShots = (episodeId: string, message?: string): void => {
    setActiveId(episodeId);
    setRoute('shots');
    if (message) notify(message);
  };

  const openImport = (): void => {
    if (route === 'shots' && shotsDirty) {
      warnDirty();
      return;
    }
    setReturnTo(route === 'script' || route === 'assets' || route === 'shots' ? route : 'home');
    setRoute('import');
  };

  const handleImported = async (result: ImportResult): Promise<void> => {
    const { added, replaced, deleted } = result.summary;
    notify(`导入完成：新增 ${added} 集 · 覆盖 ${replaced} 集 · 删除 ${deleted} 集`);
    await loadProjects();
    const list = projectId ? await window.starmix.listEpisodes(projectId) : [];
    setEpisodes(list);
    if (list.length > 0) {
      // 导入完直接进这一集，不用再从列表点一次
      setActiveId((prev) => (list.some((item) => item.id === prev) ? prev : list[0].id));
      setRoute('script');
    } else {
      setRoute('home');
    }
  };

  /** 回项目列表：从哪儿来都回到同一处，先拦住未保存的分镜 */
  const goProjects = (): void => {
    if (route === 'shots' && shotsDirty) {
      warnDirty();
      return;
    }
    setRoute('home');
  };

  /** 点项目卡进项目：有集就落到「文」，一集都没有就直接开导入 */
  const enterProject = async (id: string): Promise<void> => {
    if (route === 'shots' && shotsDirty) {
      warnDirty();
      return;
    }
    try {
      const list = await window.starmix.listEpisodes(id);
      setProjectId(id);
      setEpisodes(list);
      setActiveId(list[0]?.id ?? '');
      setFocusSegment(null);
      setFocusDuration(null);
      if (list.length > 0) {
        setRoute('script');
      } else {
        setReturnTo('home');
        setRoute('import');
      }
    } catch (cause) {
      notify(messageOf(cause), 5000);
    }
  };

  const handleCreateProject = async (input: ProjectCreateInput): Promise<void> => {
    const created = await window.starmix.createProject(input);
    await loadProjects();
    // 建完停在列表，新卡片标「当前」；点它才进项目（空项目会直接开导入）
    setProjectId(created.id);
    setEpisodes([]);
    setActiveId('');
    notify(`项目「${created.name}」已建好，点它导入小说`, 5000);
  };

  const handleRenameProject = async (id: string, name: string): Promise<void> => {
    const updated = await window.starmix.renameProject(id, name);
    await loadProjects();
    notify(`已改名为「${updated.name}」`);
  };

  const handleDeleteProject = async (id: string): Promise<void> => {
    const target = projects.find((item) => item.id === id);
    const result = await window.starmix.deleteProject(id);
    await loadProjects();
    if (id === projectId) {
      // 删掉的正是当前项目：把集与选中集一起清掉，别留悬空 id
      setProjectId('');
      setEpisodes([]);
      setActiveId('');
      setRoute('home');
    }
    const parts = [`${result.episodes} 集`, `${result.assets} 个资产`, `${result.files} 个文件`];
    notify(
      `已删除「${target?.name ?? '项目'}」：${parts.join(' · ')}${
        result.stuck > 0 ? `，${result.stuck} 个目录被占用没删净，关掉占用程序后再试` : ''
      }`,
      result.stuck > 0 ? 8000 : 5000,
    );
  };

  return (
    <div className={`app${isHome ? ' app--home' : ''}`}>
      {!isHome && (
        <Rail
          hasEpisode={Boolean(activeId)}
          hasProject={Boolean(projectId)}
          page={page}
          collapsed={!railOpen}
          onNavigate={navigate}
          onToggle={() => setRailOpen((value) => !value)}
          onOpenCreationCanvas={() => void openCreationCanvas()}
        />
      )}

      <div className="main">
        {isHome ? (
          <HomeBar
            themeMode={themeMode}
            busy={busy}
            onRefresh={() => void refresh()}
            onOpenStudio={() => navigate('studio')}
            onOpenTasks={() => navigate('tasks')}
            onOpenSettings={() => navigate('settings')}
            onChangeTheme={(next) => void changeTheme(next)}
          />
        ) : (
          <header className="topbar">
            <div className="topbar__left">
              <button type="button" className="crumb crumb--btn" onClick={goProjects} title="返回项目列表">
                {project?.name ?? '项目'}
              </button>
              <span className="crumb__sep">/</span>
              <span className="crumb crumb--strong">
                {page === 'settings' ? '配置中心' : page === 'studio' ? '工作台' : page === 'tasks' ? '任务' : episode ? `第 ${episode.seq} 集` : '—'}
                {page === 'script' && episode
                  ? ' · 文'
                  : page === 'assets' && episode
                    ? ' · 图'
                    : page === 'shots' && episode
                      ? ' · 镜'
                      : page === 'canvas' && episode
                        ? ' · 画'
                        : ''}
              </span>
            </div>
            <div className="topbar__right">
              <div className="engineswitch" role="group" aria-label="拆镜引擎">
                <span className="engineswitch__label">拆镜</span>
                <button
                  type="button"
                  className={`engineswitch__item${splitEngine === 'classic' ? ' engineswitch__item--active' : ''}`}
                  aria-pressed={splitEngine === 'classic'}
                  title="剧本引擎：先把小说转成剧本稿，再按剧本拆镜"
                  onClick={() => void changeSplitEngine('classic')}
                >
                  剧本
                </button>
                <button
                  type="button"
                  className={`engineswitch__item${splitEngine === 'novel' ? ' engineswitch__item--active' : ''}`}
                  aria-pressed={splitEngine === 'novel'}
                  title="小说引擎：直接读小说原文拆分镜，不需要先转剧本"
                  onClick={() => void changeSplitEngine('novel')}
                >
                  小说
                </button>
              </div>
              <LlmStreamMonitor />
              {episodes.length > 0 && page !== 'settings' && page !== 'tasks' && (
                <label className="picker">
                  <span className="picker__label">当前集</span>
                  <select
                    className="picker__select"
                    value={activeId}
                    onChange={(event) => {
                      if (route === 'shots' && shotsDirty) {
                        warnDirty();
                        return;
                      }
                      setActiveId(event.target.value);
                    }}
                  >
                    {episodes.map((item) => (
                      <option key={item.id} value={item.id}>
                        第 {item.seq} 集 · {item.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                className="btn"
                onClick={openImport}
                disabled={!projectId || (route === 'shots' && shotsDirty)}
              >
                导入小说
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => void refresh()} disabled={busy}>
                {busy ? '刷新中' : '刷新'}
              </button>
              <ThemeMenu mode={themeMode} onChange={(next) => void changeTheme(next)} />
            </div>
          </header>
        )}

        <div className={`content${page === 'script' ? ' content--fill' : ''}`}>
          {error && (
            <div className="alert">
              <strong>读取失败</strong>
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="placeholder">读取中…</div>
          ) : page === 'home' ? (
            <ProjectsView
              projects={projects}
              onEnter={(id) => void enterProject(id)}
              onCreate={handleCreateProject}
              onRename={handleRenameProject}
              onDelete={handleDeleteProject}
            />
          ) : page === 'script' && activeId ? (
            <ScriptView
              episodeId={activeId}
              onBack={goProjects}
              onChanged={() => setTick((value) => value + 1)}
              onOpenImport={openImport}
              onOpenSettings={() => setRoute('settings')}
            />
          ) : page === 'assets' && activeId && projectId ? (
            <AssetWorkspace
              projectId={projectId}
              episodeId={activeId}
              splitEngine={splitEngine}
              onOpenSettings={() => setRoute('settings')}
              onOpenScript={() => setRoute('script')}
            />
          ) : page === 'shots' && activeId && projectId ? (
            <ShotsView
              episodeId={activeId}
              projectId={projectId}
              splitEngine={splitEngine}
              onBack={goProjects}
              onChanged={() => setTick((value) => value + 1)}
              onDirtyChange={setShotsDirty}
              onOpenSettings={() => setRoute('settings')}
              onOpenAssets={() => setRoute('assets')}
              onOpenScript={() => setRoute('script')}
            />
          ) : page === 'canvas' && activeId ? (
            <CanvasView
              episodeId={activeId}
              focusSegmentId={focusSegment}
              focusDuration={focusDuration}
              onBack={goProjects}
              onOpenSettings={() => setRoute('settings')}
              onOpenAssets={() => setRoute('assets')}
              onChanged={() => setTick((value) => value + 1)}
            />
          ) : page === 'tasks' ? (
            <TasksView
              onOpenCanvas={openCanvasAt}
              onOpenShots={openShots}
              onOpenSettings={() => setRoute('settings')}
              onOpenCreationCanvas={(nextProjectId) => {
                if (nextProjectId) setProjectId(nextProjectId);
                void openCreationCanvas(nextProjectId ?? projectId);
              }}
            />
          ) : page === 'studio' ? (
            <StudioView onBack={goProjects} />
          ) : page === 'settings' ? (
            <SettingsView onBack={goProjects} />
          ) : null}
        </div>

      </div>

      {route === 'import' && projectId && (
        <ImportView projectId={projectId} onClose={() => setRoute(returnTo)} onDone={handleImported} />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
