import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { UpdateLanRole, UpdateSourceTest, UpdateState } from '../../../../platform/contract';
import { DEFAULT_LAN_PORT } from '../../../../platform/contract';
import { messageOf } from '../../lib/errors';
import { useCapsuleMorph } from '../../components/useCapsuleMorph';

const PHASE_TEXT: Record<UpdateState['phase'], string> = {
  idle: '还没检查',
  checking: '正在检查…',
  latest: '已是最新版本',
  available: '有新版本',
  downloading: '正在下载',
  ready: '可以安装',
  error: '更新失败',
  unsupported: '开发模式',
};

/**
 * 两种更新方式。
 * 远端（互联网经 GitHub 那种）还没做，所以它只有一句「敬请期待」，
 * 底下不摆任何可编辑的字段——摆出来就是骗人。
 */
type UpdateView = 'local' | 'remote';

/** 天线：从本机把安装包发出去的入口。只有图标，靠 title 与 aria-label 说清用途 */
function AntennaIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="8.6" r="1.7" />
      <path d="M12 10.3v10.2" />
      <path d="M9 12.8a7.2 7.2 0 0 1 0-8.4" />
      <path d="M15 12.8a7.2 7.2 0 0 0 0-8.4" />
    </svg>
  );
}

/**
 * 更新面板。
 *
 * 一台机器只可能处在两种位置之一：从别人那里取包（本地更新），
 * 或者把包发出去（侧面那枚天线）。前者是日常，所以摆在左边；
 * 后者是一次设置、长期不管，收进一个图标里，不占版面。
 *
 * 「本地更新」= 之前叫「这台机器从局域网更新」，「远端更新」= 互联网线路，
 * 还没实现，只留一个不可编辑的占位。
 */
/** showVersion=false：嵌在「关于」页时，版本由上面的信息块显示，这里不重复 */
export function UpdatePane({ showVersion = true }: { showVersion?: boolean } = {}): JSX.Element {
  const [state, setState] = useState<UpdateState | null>(null);
  const [view, setView] = useState<UpdateView>('remote');
  const [publishing, setPublishing] = useState(false);
  const [port, setPort] = useState(String(DEFAULT_LAN_PORT));
  const [dir, setDir] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [autoDownload, setAutoDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 检查更新胶囊：从按钮展开，承接版本、进度与下载入口；收拢后任务继续 */
  const checkWrapRef = useRef<HTMLSpanElement>(null);
  const checkBtnRef = useRef<HTMLButtonElement>(null);
  const checkCapRef = useRef<HTMLDivElement>(null);
  const checkCapsule = useCapsuleMorph({
    openRef: checkWrapRef,
    triggerRef: checkBtnRef,
    panelRef: checkCapRef,
  });
  const [installing, setInstalling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<UpdateSourceTest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const fail = useCallback((cause: unknown): void => {
    setError(messageOf(cause));
  }, []);

  const adopt = useCallback((next: UpdateState) => {
    setState(next);
    // 发布端设置从 savedServer 取，不看当前角色——否则在「本地更新」里保存一次，
    // 发布目录就被清成空了，下次还得重新选。
    setPort(String(next.savedServer.port || DEFAULT_LAN_PORT));
    setDir(next.savedServer.dir);
    setOwner(next.github.owner);
    setRepo(next.github.repo);
    setAutoDownload(next.autoDownload);
    // 服务器角色下 url 是空串，不能拿它去清客户端已填的地址
    if (next.lan.role === 'client') setUrl(next.lan.url);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await window.starmix.updateState();
      adopt(next);
      // 已经配好局域网地址的，直接停在「本地更新」；没配过的默认「远端更新」
      setView(next.mode === 'lan' && next.lan.role === 'client' && next.lan.url ? 'local' : 'remote');
    } catch (cause) {
      fail(cause);
    }
  }, [adopt, fail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 主进程在检查中 / 下载中也会推状态，不推的话进度条不动
  useEffect(() => {
    return window.starmix.onUpdateState((next) => setState(next));
  }, []);

  // 结果留在胶囊里 2.8s 再收拢；下载中不收，让进度一直可见
  useEffect(() => {
    if (!checkCapsule.open || busy) return undefined;
    const timer = window.setTimeout(() => checkCapsule.closePanel(), 2800);
    return () => window.clearTimeout(timer);
  }, [checkCapsule.open, busy]);

  // 弹层开着时按 Esc 关掉，与项目对话框一致
  useEffect(() => {
    if (!publishing) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPublishing(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [publishing]);

  const flash = (text: string): void => {
    setToast(text);
    window.setTimeout(() => setToast(null), 3000);
  };

  /**
   * 落盘。角色与启停由调用方给定，其余字段取当前表单。
   * dir / port 可以覆盖：选完目录要立刻生效，此时 React 状态还没刷新。
   */
  const persist = async (opts: {
    role: UpdateLanRole;
    on: boolean;
    dir?: string | null;
    port?: number;
  }): Promise<UpdateState> => {
    const applied = await window.starmix.updateSaveSettings({
      mode: 'lan',
      autoDownload,
      lanRole: opts.role,
      lanPort: opts.port ?? (Number(port) || DEFAULT_LAN_PORT),
      lanDir: opts.dir !== undefined ? opts.dir : dir,
      lanOn: opts.on,
      lanUrl: url,
      githubOwner: owner,
      githubRepo: repo,
    });
    adopt(applied);
    return applied;
  };

  const describeSaved = (applied: UpdateState): string => {
    if (applied.lan.role === 'server') {
      return applied.lan.running ? '发布服务已启动' : '发布服务已停止';
    }
    return applied.lan.url ? `已保存，从 ${applied.lan.url} 检查更新` : '更新设置已保存';
  };

  const save = async (nextOn?: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      flash(describeSaved(await persist({ role: 'server', on: nextOn === true })));
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const saveClient = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      flash(describeSaved(await persist({ role: 'client', on: state?.savedServer.on ?? false })));
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const pickDir = async (): Promise<void> => {
    setError(null);
    try {
      const picked = await window.starmix.updatePickDir();
      if (!picked) return;
      // 选完就落盘：目录里缺什么立刻能看见，不用先点启动再撞一次错。
      // 服务在跑就按新目录重启，不打断「换个包继续发」这个动作。
      setBusy(true);
      await persist({ role: 'server', on: state?.lan.running === true, dir: picked });
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  // 目录里只有安装包、没有 latest.yml：主进程算 sha512 补一份，
  // 省得人去手写那个 88 字符的 base64。
  const makeLatest = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setState(await window.starmix.updateMakeLatest());
      flash('已生成 latest.yml');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const testSource = async (): Promise<void> => {
    setTesting(true);
    setError(null);
    setTestResult(null);
    try {
      setTestResult(await window.starmix.updateTestSource(url));
    } catch (cause) {
      fail(cause);
    } finally {
      setTesting(false);
    }
  };

  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      flash('地址已复制');
    } catch {
      flash('复制失败：手动选中这行地址');
    }
  };

  // 面板上改了但没保存时，检查更新先把当前表单落盘——
  // 否则会拿旧配置去查，界面显示「服务运行中」却报「服务没启动」。
  const check = async (): Promise<void> => {
    // 这一栏就是「从别的机器取包」，没地址时别去碰配置：
    // 一旦落盘成客户端，本机正在跑的发布服务会被顺手关掉。
    if (!url.trim()) {
      setError('先填服务器地址：在另一台机器上点那枚天线，把地址复制过来');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (dirty) await persist({ role: 'client', on: state?.savedServer.on ?? false });
      setState(await window.starmix.updateCheck());
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const download = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setState(await window.starmix.updateDownload());
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  /** 检查/下载都从按钮展开胶囊；结果与进度在胶囊里看，不再挤在行内 */
  const checkFromCapsule = (): void => {
    if (!checkCapsule.open) checkCapsule.openPanel();
    void check();
  };

  const downloadFromCapsule = (): void => {
    if (!checkCapsule.open) checkCapsule.openPanel();
    void download();
  };

  const install = (): void => {
    if (installing) return;
    setInstalling(true);
    setError(null);
    // Let the pending state paint before quitAndInstall starts the installer and exits.
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        void window.starmix.updateInstall().catch((cause) => {
          setInstalling(false);
          fail(cause);
        });
      }, 120);
    });
  };

  if (!state) return <section className="settings__pane">{error ?? '读取中…'}</section>;

  const dirty =
    state.mode !== 'lan' ||
    (Number(port) || DEFAULT_LAN_PORT) !== (state.savedServer.port || DEFAULT_LAN_PORT) ||
    dir !== state.savedServer.dir ||
    url !== state.lan.url ||
    owner !== state.github.owner ||
    repo !== state.github.repo ||
    autoDownload !== state.autoDownload;

  const needsLatest =
    state.lan.files.some((name) => name.endsWith('.exe')) && !state.lan.files.includes('latest.yml');

  return (
    <section className="settings__pane">
      <div className="settings__panehead">
        <div>
          <h3>更新</h3>
        </div>
        {showVersion && <span className="settings__version">当前版本 {state.currentVersion}</span>}
      </div>

      <div className="upchoose">
        <button
          type="button"
          className={`upchoose__btn${view === 'local' ? ' upchoose__btn--on' : ''}`}
          aria-pressed={view === 'local'}
          onClick={() => {
            setView('local');
            setError(null);
          }}
        >
          本地更新
        </button>
        <button
          type="button"
          className={`upchoose__btn${view === 'remote' ? ' upchoose__btn--on' : ''}`}
          aria-pressed={view === 'remote'}
          onClick={() => {
            setView('remote');
            setError(null);
          }}
        >
          远端更新
        </button>
        <button
          type="button"
          className="upchoose__icon"
          title="从本机发布更新"
          aria-label="从本机发布更新"
          onClick={() => {
            setPublishing(true);
            setError(null);
          }}
        >
          <AntennaIcon />
        </button>
      </div>

      {view === 'remote' && <div className="upsoon">敬请期待</div>}

      {view === 'local' && (
        <>
          <div className="updatepanel">
            <div className="updatepanel__status">
              <span className={`updatepanel__phase updatepanel__phase--${state.phase}`}>
                {PHASE_TEXT[state.phase]}
                {state.nextVersion ? ` · ${state.nextVersion}` : ''}
              </span>
              {state.message && <span className="updatepanel__message">{state.message}</span>}
              {state.phase === 'downloading' && (
                <div className="updatepanel__bar">
                  <span style={{ width: `${state.percent}%` }} />
                </div>
              )}
            </div>

            <div className="updatepanel__actions">
              <span className="upcheck" ref={checkWrapRef}>
                <button ref={checkBtnRef} type="button" className="btn" disabled={busy} onClick={checkFromCapsule}>
                  {busy ? '处理中…' : '检查更新'}
                  {!checkCapsule.open && (state.phase === 'available' || state.phase === 'downloading' || state.phase === 'ready') && (
                    <span className="upcheck__dot" aria-hidden="true" />
                  )}
                </button>
                {checkCapsule.open && (
                  <div
                    ref={checkCapRef}
                    className={`upcap upcap--${checkCapsule.phase}`}
                    style={checkCapsule.geometry ? {
                      left: checkCapsule.geometry.left,
                      top: checkCapsule.geometry.top,
                      right: 'auto',
                      bottom: 'auto',
                      width: checkCapsule.geometry.width,
                      height: checkCapsule.geometry.height,
                      borderRadius: checkCapsule.geometry.radius,
                    } : undefined}
                  >
                    <div className="upcap__morph">
                      <div className="upcap__head">
                        <span className={`updatepanel__phase updatepanel__phase--${state.phase}`}>
                          {PHASE_TEXT[state.phase]}
                          {state.nextVersion ? ` · ${state.nextVersion}` : ''}
                        </span>
                        <span className="upcap__meta">
                          {state.phase === 'downloading' ? `${state.percent}%` : `当前 ${state.currentVersion}`}
                        </span>
                      </div>
                      {state.message && <p className="upcap__msg">{state.message}</p>}
                      {state.phase === 'downloading' && (
                        <div className="upcap__bar">
                          <span style={{ width: `${state.percent}%` }} />
                        </div>
                      )}
                      <div className="upcap__actions">
                        <button type="button" className="btn btn--small btn--ghost" onClick={() => checkCapsule.closePanel()}>
                          收拢
                        </button>
                        {state.phase === 'available' && (
                          <button type="button" className="btn btn--small btn--primary" disabled={busy} onClick={downloadFromCapsule}>
                            下载这一版
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </span>
              {state.phase === 'available' && (
                <button type="button" className="btn" disabled={busy} onClick={() => void download()}>
                  下载这一版
                </button>
              )}
              {state.phase === 'ready' && (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={installing}
                  onClick={install}
                >
                  {installing ? '正在退出并启动安装程序…' : '退出并安装（未保存的编辑会丢）'}
                </button>
              )}
            </div>

            {installing && (
              <p className="updatepanel__installing" role="status" aria-live="polite">
                更新已下载，正在关闭织星并启动安装程序…
              </p>
            )}

            {state.releaseNotes && <pre className="updatepanel__notes">{state.releaseNotes}</pre>}
          </div>

          <p className="updatelead">
            在另一台机器上点「远端更新」右边那枚天线，把它显示的 http://… 复制到这里。
          </p>

          <div className="formrow">
            <span>服务器地址</span>
            <input
              type="text"
              value={url}
              placeholder="192.168.1.20:8730"
              onChange={(event) => {
                setUrl(event.target.value);
                setTestResult(null);
              }}
            />
          </div>

          <div className="testrow">
            <button
              type="button"
              className="btn"
              disabled={busy || testing || !url.trim()}
              onClick={() => void testSource()}
            >
              {testing ? '连接中…' : '测试连接'}
            </button>
            {testResult && (
              <span className={`testrow__result${testResult.ok ? ' testrow__result--ok' : ' testrow__result--bad'}`}>
                {testResult.ok
                  ? `已连上 · 版本 ${testResult.version} · ${testResult.latencyMs} ms`
                  : testResult.message}
              </span>
            )}
          </div>

          {state.lan.role === 'client' && state.lan.url && (
            <div className="lanstate">
              <span className="lanstate__dot" />
              <span>已保存：{state.lan.url}</span>
            </div>
          )}

          <label className="checkrow">
            <input
              type="checkbox"
              checked={autoDownload}
              onChange={(event) => setAutoDownload(event.target.checked)}
            />
            <span>发现新版本后自动下载（下载完仍要你点「退出并安装」）</span>
          </label>

          <div className="settings__panefoot">
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || !url.trim()}
              onClick={() => void saveClient()}
            >
              {busy ? '处理中…' : '保存设置'}
            </button>
          </div>
        </>
      )}

      {error && !publishing && <div className="alert">{error}</div>}
      {toast && <div className="toast">{toast}</div>}

      {publishing && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="从本机发布更新">
          <div className="dialog updlg">
            <header className="dialog__head">
              <div>
                <div className="view__eyebrow">发布</div>
                <h2 className="dialog__title">从本机发布更新</h2>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setPublishing(false)} disabled={busy}>
                关闭
              </button>
            </header>

            <div className="dialog__body">
              {error && <div className="alert">{error}</div>}

              <div className="formrow">
                <span>发布目录</span>
                <div className="formrow__row">
                  <input type="text" readOnly value={dir ?? ''} placeholder="放 latest.yml 与安装包" />
                  <button type="button" className="btn" disabled={busy} onClick={() => void pickDir()}>
                    选择目录
                  </button>
                </div>
              </div>

              <div className="formrow">
                <span>端口</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                />
              </div>

              <div className="serverbar">
                <div className={`lanstate${state.lan.running ? ' lanstate--on' : ''}`}>
                  <span className="lanstate__dot" />
                  <span>{state.lan.running ? `服务运行中 · 端口 ${state.lan.port}` : '服务未启动'}</span>
                </div>
                <button
                  type="button"
                  className={`btn${state.lan.running ? '' : ' btn--primary'}`}
                  disabled={busy || !dir}
                  onClick={() => void save(!state.lan.running)}
                >
                  {state.lan.running ? '停止服务' : '启动服务'}
                </button>
              </div>

              {state.lan.problem && <div className="alert alert--warn">{state.lan.problem}</div>}

              {needsLatest && (
                <div className="serverbar">
                  <span className="lanaddr__label">缺版本声明，别的设备会以为已是最新</span>
                  <button type="button" className="btn" disabled={busy} onClick={() => void makeLatest()}>
                    生成 latest.yml
                  </button>
                </div>
              )}

              {state.lan.running && state.lan.urls.length > 0 && (
                <div className="lanaddr">
                  <span className="lanaddr__label">其他设备填这个地址</span>
                  {state.lan.urls.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="lanaddr__item"
                      title="点击复制"
                      onClick={() => void copy(item)}
                    >
                      <span>{item}</span>
                      <span className="lanaddr__copy">复制</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="lanfiles">
                {state.lan.files.length === 0 ? (
                  <span>目录里还没有可发布的文件</span>
                ) : (
                  state.lan.files.map((name) => (
                    <span key={name} className="lanfiles__item">
                      {name}
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
