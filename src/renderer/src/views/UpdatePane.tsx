import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { UpdateState } from '../../../shared/contract';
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

/**
 * 更新面板：当前版本、检查更新、下载与安装。
 *
 * 「退出并安装」会直接关掉应用，所以放在最后一步，并且按钮上写明
 * 未保存的编辑会丢——这个提示不能省，省了就是数据事故。
 */
export function UpdatePane(): JSX.Element {
  const [state, setState] = useState<UpdateState | null>(null);
  const [url, setUrl] = useState('');
  const [autoDownload, setAutoDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const fail = useCallback((cause: unknown): void => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await window.starmix.updateState();
      setState(next);
      setUrl(next.url ?? '');
      setAutoDownload(next.autoDownload);
    } catch (cause) {
      fail(cause);
    }
  }, [fail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 主进程在检查中 / 下载中也会推状态，不推的话进度条不动
  useEffect(() => {
    return window.starmix.onUpdateState((next) => setState(next));
  }, []);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.updateSaveSettings({ url, autoDownload });
      setState(next);
      setToast(next.url ? '更新地址已保存' : '已关闭自动更新');
      window.setTimeout(() => setToast(null), 3000);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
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

        {state.releaseNotes && (
          <pre className="updatepanel__notes">{state.releaseNotes}</pre>
        )}
      </div>

      <div className="settings__panehead">
        <div>
          <h3>更新地址</h3>
        </div>
      </div>

      <div className="formrow">
        <span>latest.yml 所在目录</span>
        <input
          type="text"
          value={url}
          placeholder="https://download.example.com/starmix"
          onChange={(event) => setUrl(event.target.value)}
        />
      </div>

      <label className="checkrow">
        <input
          type="checkbox"
          checked={autoDownload}
          onChange={(event) => setAutoDownload(event.target.checked)}
        />
        <span>发现新版本后自动下载（下载完仍要你点「退出并安装」）</span>
      </label>

      <div className="settings__panefoot">
        <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
          保存地址
        </button>
      </div>

      <div className="notice">
        <h4>发布一次新版要做什么</h4>
        <p>
          改 <code>package.json</code> 里的 <code>version</code> → 跑 <code>npm run release</code>。
          它会打一个 <code>v</code> 开头的 tag、用 electron-builder 打出安装包，并在{' '}
          <code>release/</code> 里生成 <code>latest.yml</code>（版本号、文件名、体积、校验和）。
          上传由你决定：把 <code>release/</code> 里的文件放到上面这个地址对应的目录即可。
          <b>release 只在你自己要求时执行，不会自动发版。</b>
        </p>
      </div>

      {error && <div className="alert">{error}</div>}
      {toast && <div className="toast">{toast}</div>}
    </section>
  );
}
