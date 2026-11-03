import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { UpdateMode, UpdateState } from '../../../shared/contract';
import { messageOf } from '../lib/errors';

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

const MODE_TEXT: Record<UpdateMode, string> = {
  off: '关闭',
  lan: '局域网',
  github: '互联网（GitHub）',
};

/**
 * 更新面板：当前版本、线路选择、检查 / 下载 / 安装。
 *
 * 线路只有两种真实来源（局域网自建服务、GitHub 仓库），地址由主进程推导，
 * 界面上不让人手写 URL——手写 URL 是最容易填错、也最难排查的一项。
 *
 * 「退出并安装」会直接关掉应用，所以放在最后一步，并且按钮上写明
 * 未保存的编辑会丢——这个提示不能省，省了就是数据事故。
 */
export function UpdatePane(): JSX.Element {
  const [state, setState] = useState<UpdateState | null>(null);
  const [mode, setMode] = useState<UpdateMode>('off');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('8730');
  const [dir, setDir] = useState<string | null>(null);
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [autoDownload, setAutoDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // 只认已保存的 host：输入框里刚敲的字还没落盘，不能拿它当「已经生效」
  const activeHost = state?.lan.host ?? '';

  const fail = useCallback((cause: unknown): void => {
    setError(messageOf(cause));
  }, []);

  const adopt = useCallback((next: UpdateState) => {
    setState(next);
    setMode(next.mode);
    setHost(next.lan.host);
    setPort(String(next.lan.port));
    setDir(next.lan.dir);
    setOwner(next.github.owner);
    setRepo(next.github.repo);
    setAutoDownload(next.autoDownload);
  }, []);

  const refresh = useCallback(async () => {
    try {
      adopt(await window.starmix.updateState());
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

  const flash = (text: string): void => {
    setToast(text);
    window.setTimeout(() => setToast(null), 3000);
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const typedHost = host.trim();
      const next = await window.starmix.updateSaveSettings({
        mode,
        autoDownload,
        lanHost: host,
        lanPort: Number(port),
        lanDir: dir,
        githubOwner: owner,
        githubRepo: repo,
      });
      adopt(next);
      if (typedHost && next.lan.host === '') {
        // 主进程把本机名/本机 IP 归一成了「留空」，这里说清楚，免得以为填丢了
        flash(`已保存：${typedHost} 是本机，按本机服务器处理`);
      } else {
        flash(next.mode === 'lan' && next.lan.running ? '已保存，局域网服务已启动' : '更新设置已保存');
      }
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
      if (picked) setDir(picked);
    } catch (cause) {
      fail(cause);
    }
  };

  const check = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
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

  if (!state) return <section className="settings__pane">{error ?? '读取中…'}</section>;

  return (
    <section className="settings__pane">
      <div className="settings__panehead">
        <div>
          <h3>更新</h3>
        </div>
        <span className="settings__version">当前版本 {state.currentVersion}</span>
      </div>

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
          <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
            {busy ? '处理中…' : '检查更新'}
          </button>
          {state.phase === 'available' && (
            <button type="button" className="btn" disabled={busy} onClick={() => void download()}>
              下载这一版
            </button>
          )}
          {state.phase === 'ready' && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                window.starmix.updateInstall();
              }}
            >
              退出并安装（未保存的编辑会丢）
            </button>
          )}
        </div>

        {state.releaseNotes && <pre className="updatepanel__notes">{state.releaseNotes}</pre>}
      </div>

      <div className="settings__panehead">
        <div>
          <h3>更新线路</h3>
        </div>
      </div>

      <div className="modeswitch" role="radiogroup" aria-label="更新线路">
        {(Object.keys(MODE_TEXT) as UpdateMode[]).map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={mode === key}
            className={`modeswitch__item${mode === key ? ' modeswitch__item--on' : ''}`}
            onClick={() => setMode(key)}
          >
            <span className="modeswitch__label">{MODE_TEXT[key]}</span>
          </button>
        ))}
      </div>

      {mode === 'lan' && (
        <>
          <div className="formrow">
            <span>服务器地址</span>
            <input
              type="text"
              value={host}
              placeholder="留空 = 本机当服务器"
              onChange={(event) => setHost(event.target.value)}
            />
          </div>

          <div className="formrow">
            <span>{activeHost ? '服务器端口' : '监听端口'}</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={port}
              onChange={(event) => setPort(event.target.value)}
            />
          </div>

          {!activeHost && (
            <div className="formrow">
              <span>发布目录</span>
              <div className="formrow__row">
                <input type="text" readOnly value={dir ?? ''} placeholder="还没选" />
                <button type="button" className="btn" onClick={() => void pickDir()}>
                  选择目录
                </button>
              </div>
            </div>
          )}

          {activeHost ? (
            <div className="lanstate">
              <span className="lanstate__dot" />
              <span>从 {activeHost} 更新</span>
              <span className="lanstate__urls">
                <code>{`http://${activeHost}:${state.lan.port}/`}</code>
              </span>
            </div>
          ) : (
            <div className={`lanstate${state.lan.running ? ' lanstate--on' : ''}`}>
              <span className="lanstate__dot" />
              <span>{state.lan.running ? `服务运行中 · 端口 ${state.lan.port}` : '服务未启动'}</span>
              {state.lan.running && state.lan.urls.length > 0 && (
                <span className="lanstate__urls">
                  其他设备填：
                  {state.lan.urls.map((url) => (
                    <code key={url}>{url}</code>
                  ))}
                </span>
              )}
            </div>
          )}

          {state.lan.problem && <div className="alert alert--warn">{state.lan.problem}</div>}

          {!activeHost && (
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
          )}
        </>
      )}

      {mode === 'github' && (
        <>
          <div className="formrow">
            <span>仓库作者</span>
            <input
              type="text"
              value={owner}
              placeholder="owner"
              onChange={(event) => setOwner(event.target.value)}
            />
          </div>
          <div className="formrow">
            <span>仓库名</span>
            <input
              type="text"
              value={repo}
              placeholder="starmix"
              onChange={(event) => setRepo(event.target.value)}
            />
          </div>
          <div className="formrow">
            <span>更新地址</span>
            <input
              type="text"
              readOnly
              value={
                owner && repo
                  ? `https://github.com/${owner}/${repo}/releases/latest/download/`
                  : '填好作者与仓库名后自动生成'
              }
            />
          </div>
          {!owner || !repo ? (
            <div className="alert alert--warn">这条线路还没配仓库，检查更新会直接报错。先填作者和仓库名。</div>
          ) : null}
        </>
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
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void save()}>
          {busy ? '处理中…' : '保存线路'}
        </button>
      </div>

      {error && <div className="alert">{error}</div>}
      {toast && <div className="toast">{toast}</div>}
    </section>
  );
}
