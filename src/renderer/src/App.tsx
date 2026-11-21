import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  EpisodeSummary,
  ImportResult,
  ProjectCreateInput,
  ProjectSummary,
} from '../../platform/contract';
import { Rail } from './components/Rail';
import type { RailPage } from './components/Rail';
import { buildSteps } from './lib/steps';
import type { PipelineStep } from './lib/steps';
import { HomeView } from '../../features/project/renderer/HomeView';
import { ScriptView } from '../../features/script/renderer/ScriptView';
import { AssetWorkspace } from '../../features/asset/renderer/AssetWorkspace';
import { SettingsView } from './views/SettingsView';
import { ShotsView } from '../../features/canvas/renderer/ShotsView';
import { ImportView } from '../../features/project/renderer/ImportView';
import { CanvasView } from '../../features/canvas/renderer/CanvasView';
import { CreationCanvasView } from '../../features/creation-canvas/renderer/CreationCanvasView';
import { TasksView } from './views/TasksView';
import { StudioView } from './views/StudioView';
import { ProjectDialog } from '../../features/project/renderer/ProjectDialog';
import { LlmStreamMonitor } from './components/LlmStreamMonitor';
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
      view === 'creation' ||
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
  // 侧栏开合跟着页面走：首页展开，其余页面收起把宽度让给内容。
  // 手动点收起/展开只在本次停留有效，换页就回到默认规则。
  const [railOpen, setRailOpen] = useState(true);
  const [projectsOpen, setProjectsOpen] = useState(false);

  const loadProjects = useCallback(async () => {
    setBusy(true);
    try {
      const list = await window.starmix.listProjects();
      setProjects(list);
      setProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? '')));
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
  const steps = useMemo<PipelineStep[]>(() => (episode ? buildSteps(episode) : []), [episode]);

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
    if (next === 'creation' && !projectId) {
      notify('先选择或新建一个项目', 3000);
      return;
    }
    setRoute(next);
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

  const handleImported = (result: ImportResult): void => {
    const { added, replaced, deleted } = result.summary;
    notify(`导入完成：新增 ${added} 集 · 覆盖 ${replaced} 集 · 删除 ${deleted} 集`);
    setRoute(returnTo);
    void refresh();
  };

  const openProjects = (): void => {
    if (route === 'shots' && shotsDirty) {
      warnDirty();
      return;
    }
    setProjectsOpen(true);
  };

  const handleCreateProject = async (input: ProjectCreateInput): Promise<void> => {
    const created = await window.starmix.createProject(input);
    await loadProjects();
    setProjectId(created.id);
    setActiveId('');
    setProjectsOpen(false);
    setRoute('home');
    notify(`项目「${created.name}」已建好，下一步导入小说`, 5000);
  };

  const handleRenameProject = async (id: string, name: string): Promise<void> => {
    const updated = await window.starmix.renameProject(id, name);
    await loadProjects();
    notify(`已改名为「${updated.name}」`);
  };

  const handleUpdateDefaults = async (
    id: string,
    input: { durationTarget: number; aspectRatio: string },
  ): Promise<void> => {
    await window.starmix.updateProjectDefaults(id, input);
    await loadProjects();
    notify(`之后导入的新集：${input.durationTarget} 秒 / 段 · ${input.aspectRatio}`);
  };

  const handleDeleteProject = async (id: string): Promise<void> => {
    const target = projects.find((item) => item.id === id);
    const result = await window.starmix.deleteProject(id);
    await loadProjects();
    if (id === projectId) {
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
    <div className="app">
      <Rail
        project={project}
        episodeCount={episodes.length}
        hasEpisode={Boolean(activeId)}
        hasProject={Boolean(projectId)}
        page={route === 'import' ? returnTo : route}
        collapsed={!railOpen}
        onNavigate={navigate}
        onToggle={() => setRailOpen((value) => !value)}
        onOpenProjects={openProjects}
      />

      <div className="main">
        <header className="topbar">
          <div className="topbar__left">
            <button type="button" className="crumb crumb--btn" onClick={openProjects} title="切换或新建项目">
              {project?.name ?? '新建项目'}
            </button>
            <span className="crumb__sep">/</span>
            <span className="crumb crumb--strong">
              {route === 'settings' ? '配置中心' : route === 'studio' ? '工作台' : route === 'tasks' ? '任务' : route === 'creation' ? '创作画布' : episode ? `第 ${episode.seq} 集` : '—'}
              {route === 'script' && episode
                ? ' · 文'
                : route === 'assets' && episode
                  ? ' · 图'
                  : route === 'shots' && episode
                    ? ' · 镜'
                    : route === 'canvas' && episode
                      ? ' · 画'
                      : ''}
            </span>
          </div>
          <div className="topbar__right">
            <LlmStreamMonitor />
            {episodes.length > 0 && route !== 'import' && route !== 'settings' && route !== 'tasks' && route !== 'creation' && (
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
          </div>
        </header>

        <div className="content">
          {error && (
            <div className="alert">
              <strong>读取失败</strong>
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="placeholder">读取中…</div>
          ) : route === 'script' && activeId ? (
            <ScriptView
              episodeId={activeId}
              onBack={() => setRoute('home')}
              onChanged={() => setTick((value) => value + 1)}
              onOpenImport={openImport}
              onOpenSettings={() => setRoute('settings')}
            />
          ) : route === 'assets' && activeId && projectId ? (
            <AssetWorkspace
              projectId={projectId}
              episodeId={activeId}
              onOpenSettings={() => setRoute('settings')}
              onOpenScript={() => setRoute('script')}
            />
          ) : route === 'shots' && activeId && projectId ? (
            <ShotsView
              episodeId={activeId}
              projectId={projectId}
              onBack={() => setRoute('home')}
              onChanged={() => setTick((value) => value + 1)}
              onDirtyChange={setShotsDirty}
              onOpenSettings={() => setRoute('settings')}
              onOpenAssets={() => setRoute('assets')}
              onOpenScript={() => setRoute('script')}
            />
          ) : route === 'canvas' && activeId ? (
            <CanvasView
              episodeId={activeId}
              focusSegmentId={focusSegment}
              focusDuration={focusDuration}
              onBack={() => setRoute('home')}
              onOpenSettings={() => setRoute('settings')}
              onOpenAssets={() => setRoute('assets')}
              onChanged={() => setTick((value) => value + 1)}
            />
          ) : route === 'creation' && projectId ? (
            <CreationCanvasView projectId={projectId} projectName={project?.name ?? '项目'} onOpenAssets={() => {
              if (activeId) setRoute('assets');
              else notify('先导入小说并创建一集，才能打开资产库');
            }} />
          ) : route === 'tasks' ? (
            <TasksView
              onOpenCanvas={openCanvasAt}
              onOpenShots={openShots}
              onOpenSettings={() => setRoute('settings')}
              onOpenCreationCanvas={(nextProjectId) => {
                if (nextProjectId) setProjectId(nextProjectId);
                setRoute('creation');
              }}
            />
          ) : route === 'studio' ? (
            <StudioView onBack={() => setRoute('home')} />
          ) : route === 'settings' ? (
            <SettingsView onBack={() => setRoute('home')} />
          ) : episode ? (
            <HomeView
              episode={episode}
              steps={steps}
              onOpenScript={() => setRoute('script')}
              onOpenAssets={() => setRoute('assets')}
              onOpenShots={() => setRoute('shots')}
              onOpenCanvas={() => {
                setFocusSegment(null);
                setFocusDuration(null);
                setRoute('canvas');
              }}
            />
          ) : (
            <div className="empty">
              <div className="empty__title">{project ? '还没有任何一集' : '还没有项目'}</div>
              <p className="empty__lead">
                {project
                  ? '导入小说、按章节切集后，这里会出现每一集的四步进度。'
                  : '一个项目装一部作品的全部剧本、资产、分镜与成片。'}
              </p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={project ? openImport : openProjects}
              >
                {project ? '导入小说' : '新建项目'}
              </button>
            </div>
          )}
        </div>

      </div>

      {route === 'import' && projectId && (
        <ImportView projectId={projectId} onClose={() => setRoute(returnTo)} onDone={handleImported} />
      )}

      {projectsOpen && (
        <ProjectDialog
          projects={projects}
          currentId={projectId}
          onClose={() => setProjectsOpen(false)}
          onSelect={(id) => {
            setProjectId(id);
            setProjectsOpen(false);
          }}
          onCreate={handleCreateProject}
          onRename={handleRenameProject}
          onUpdateDefaults={handleUpdateDefaults}
          onDelete={handleDeleteProject}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
