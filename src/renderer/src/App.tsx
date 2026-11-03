import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { EpisodeSummary, ImportResult, ProjectSummary } from '../../shared/contract';
import { Rail } from './components/Rail';
import type { RailPage } from './components/Rail';
import { buildSteps } from './lib/steps';
import type { PipelineStep } from './lib/steps';
import { HomeView } from './views/HomeView';
import { ScriptView } from './views/ScriptView';
import { AssetsView } from './views/AssetsView';
import { SettingsView } from './views/SettingsView';
import { ShotsView } from './views/ShotsView';
import { ImportView } from './views/ImportView';
import { CanvasView } from './views/CanvasView';
import { TasksView } from './views/TasksView';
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
  const [shotsDirty, setShotsDirty] = useState(false);
  // 从任务页跳画页时指定看哪一段；平时为空，画页照旧落在第一段
  const [focusSegment, setFocusSegment] = useState<string | null>(null);
  const [focusDuration, setFocusDuration] = useState<number | null>(null);
  // 侧栏默认展开；进功能页自动收起，把宽度让给分镜表与画布。首页与设置页保持展开
  const [railOpen, setRailOpen] = useState(true);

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

  const warnDirty = (): void => {
    setToast('分镜有未保存修改，先保存或撤销');
    window.setTimeout(() => setToast(null), 3000);
  };

  const navigate = (next: RailPage): void => {
    if (route === 'shots' && shotsDirty && next !== 'shots') {
      warnDirty();
      return;
    }
    setRoute(next);
  };

  // 换页时按目标页决定侧栏开合：只认 route 变化，手动展开后切集不会被打回收起
  useEffect(() => {
    setRailOpen(route === 'home' || route === 'settings' || route === 'import');
  }, [route]);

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
    if (message) {
      setToast(message);
      window.setTimeout(() => setToast(null), 4000);
    }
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
    setToast(`导入完成：新增 ${added} 集 · 覆盖 ${replaced} 集 · 删除 ${deleted} 集`);
    window.setTimeout(() => setToast(null), 4000);
    setRoute(returnTo);
    void refresh();
  };

  return (
    <div className={`app${railOpen ? '' : ' app--rail-closed'}`}>
      <Rail
        project={project}
        episodeCount={episodes.length}
        page={route === 'import' ? returnTo : route}
        collapsed={!railOpen}
        onNavigate={navigate}
        onToggle={() => setRailOpen((value) => !value)}
      />

      <div className="main">
        <header className="topbar">
          <div className="topbar__left">
            <span className="crumb">{project?.name ?? '未选择项目'}</span>
            <span className="crumb__sep">/</span>
            <span className="crumb crumb--strong">
              {route === 'settings' ? '配置中心' : route === 'tasks' ? '任务' : episode ? `第 ${episode.seq} 集` : '—'}
              {route === 'script' && episode
                ? ' · 剧本'
                : route === 'assets' && episode
                  ? ' · 资产'
                  : route === 'shots' && episode
                    ? ' · 分镜'
                    : route === 'canvas' && episode
                      ? ' · 成片'
                      : ''}
            </span>
          </div>
          <div className="topbar__right">
            {episodes.length > 0 && route !== 'import' && route !== 'settings' && route !== 'tasks' && (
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
            <AssetsView
              projectId={projectId}
              episodeId={activeId}
              onBack={() => setRoute('home')}
              onOpenSettings={() => setRoute('settings')}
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
            />
          ) : route === 'canvas' && activeId ? (
            <CanvasView
              episodeId={activeId}
              focusSegmentId={focusSegment}
              focusDuration={focusDuration}
              onBack={() => setRoute('home')}
              onOpenSettings={() => setRoute('settings')}
              onChanged={() => setTick((value) => value + 1)}
            />
          ) : route === 'tasks' ? (
            <TasksView
              onOpenCanvas={openCanvasAt}
              onOpenShots={openShots}
              onOpenSettings={() => setRoute('settings')}
            />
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
              <div className="empty__title">{project ? '还没有任何一集' : '数据库里还没有项目'}</div>
              <p className="empty__text">
                {project
                  ? '导入小说、按章节切集后，这里会出现每一集的四步进度。'
                  : '请先运行 npm run db:seed 写入演示项目，或在数据库里建一个项目。'}
              </p>
              {project && (
                <button type="button" className="btn btn--primary" onClick={openImport}>
                  导入小说
                </button>
              )}
            </div>
          )}
        </div>

      </div>

      {route === 'import' && projectId && (
        <ImportView projectId={projectId} onClose={() => setRoute(returnTo)} onDone={handleImported} />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
