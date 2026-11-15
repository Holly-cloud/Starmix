import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type {
  ComfyWorkflowView,
  ConfigView,
  ProviderKind,
  ProviderView,
  VideoBackend,
} from '../../../platform/contract';
import { messageOf } from '../lib/errors';
import { DEFAULT_COMFY_URL, comfyConnectionMode } from '../../../platform/comfy/comfy-connection';
import type { ComfyConnectionMode } from '../../../platform/comfy/comfy-connection';

const KINDS: Array<{ value: ProviderKind; label: string }> = [
  { value: 'llm', label: 'LLM' },
  { value: 'image', label: '图像' },
  { value: 'video', label: '视频' },
];

/** 视频服务走哪套协议 */
const VIDEO_BACKENDS: Array<{ value: VideoBackend; label: string; hint: string }> = [
  { value: 'api', label: '线上 API', hint: '提交任务后轮询下载，需要 API Key' },
  { value: 'comfy', label: '本地 ComfyUI', hint: '可直接连接本机或局域网的 ComfyUI，也支持 SSH 隧道' },
];

export function ProviderDialog({
  provider,
  initialKind,
  onClose,
  onSaved,
}: {
  provider: ProviderView | null;
  /** 从哪个分组点的「添加」——弹窗里类型就预选哪一种 */
  initialKind?: ProviderKind;
  onClose: () => void;
  onSaved: (config: ConfigView, message: string) => void;
}): JSX.Element {
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? initialKind ?? 'llm');
  const [name, setName] = useState(provider?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '');
  const [model, setModel] = useState(provider?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [temperature, setTemperature] = useState(
    provider?.params.temperature === null || provider?.params.temperature === undefined
      ? ''
      : String(provider.params.temperature),
  );
  const [maxTokens, setMaxTokens] = useState(
    provider?.params.maxTokens === null || provider?.params.maxTokens === undefined
      ? ''
      : String(provider.params.maxTokens),
  );
  const [timeoutMs, setTimeoutMs] = useState(
    provider?.params.timeoutMs === null || provider?.params.timeoutMs === undefined
      ? ''
      : String(provider.params.timeoutMs),
  );
  const [videoMaxSeconds, setVideoMaxSeconds] = useState(
    provider?.params.videoMaxSeconds === null || provider?.params.videoMaxSeconds === undefined
      ? ''
      : String(provider.params.videoMaxSeconds),
  );
  const [videoBackend, setVideoBackend] = useState<VideoBackend>(
    provider?.params.videoBackend ?? 'api',
  );
  const [comfyWorkflowId, setComfyWorkflowId] = useState(provider?.params.comfyWorkflowId ?? '');
  const [comfyConnection, setComfyConnection] = useState<ComfyConnectionMode>(comfyConnectionMode(provider?.params.comfySshHost));
  const [comfyUrl, setComfyUrl] = useState(comfyConnectionMode(provider?.params.comfySshHost) === 'http' ? provider?.params.comfySshHost || DEFAULT_COMFY_URL : DEFAULT_COMFY_URL);
  const [comfySshHost, setComfySshHost] = useState(comfyConnectionMode(provider?.params.comfySshHost) === 'ssh' ? provider?.params.comfySshHost ?? '' : '');
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const comfyTarget = comfyConnection === 'http' ? comfyUrl : comfySshHost;
  const [workflows, setWorkflows] = useState<ComfyWorkflowView[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * 本地 ComfyUI 不用接口地址，也没有线上模型名——
   * 它跑的是工作流，地址由 HTTP 直连或 SSH 隧道填写。
   */
  const comfy = kind === 'video' && videoBackend === 'comfy';

  // 只有选了 ComfyUI 才需要工作流清单
  useEffect(() => {
    if (kind !== 'video' || videoBackend !== 'comfy') return;
    let alive = true;
    void window.starmix
      .listComfyWorkflows()
      .then((list) => {
        if (alive) setWorkflows(list);
      })
      .catch(() => {
        if (alive) setWorkflows([]);
      });
    return () => {
      alive = false;
    };
  }, [kind, videoBackend]);

  const importWorkflow = async (): Promise<void> => {
    setImporting(true);
    setError(null);
    setImportNotice(null);
    try {
      const picked = await window.starmix.pickComfyWorkflowFile();
      if (!picked) return;
      const safeName = picked.fileName.replace(/\.json$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 70);
      const result = await window.starmix.importComfyWorkflow({
        filePath: picked.filePath,
        id: 'import_' + (safeName || 'workflow'),
        sshHost: comfyTarget,
      });
      setWorkflows(await window.starmix.listComfyWorkflows());
      setComfyWorkflowId(result.id);
      setImportNotice(`已导入并选择「${result.id}」${result.warnings.length ? `，${result.warnings.join('；')}` : ''}。工作流已保存在本机；保存服务后可测试连接。`);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setImporting(false);
    }
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const toNumber = (value: string): number | null => (value.trim() === '' ? null : Number(value));
      const next = await window.starmix.saveProvider({
        id: provider?.id,
        kind,
        name,
        // 本地 ComfyUI 用不到这两项：地址在 comfySshHost、模型名是工作流
        baseUrl: comfy ? '' : baseUrl,
        model: comfy ? '' : model,
        params: {
          temperature: toNumber(temperature),
          maxTokens: toNumber(maxTokens),
          timeoutMs: toNumber(timeoutMs),
          videoMaxSeconds: toNumber(videoMaxSeconds),
          videoBackend: kind === 'video' ? videoBackend : null,
          comfyWorkflowId: comfy ? comfyWorkflowId.trim() : null,
          comfySshHost: comfy ? comfyTarget.trim() : null,
        },
        apiKey: clearKey ? '' : apiKey.trim() ? apiKey.trim() : undefined,
      });
      onSaved(next, provider ? '服务已更新' : '已添加服务');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="模型服务">
      <div className="dialog dialog--wide dialog--provider">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">配置中心</div>
            <h2 className="dialog__title">{provider ? '编辑服务' : '添加服务'}</h2>
          </div>
          <button type="button" className="btn btn--ghost" disabled={busy || importing} onClick={onClose}>
            关闭
          </button>
        </header>

        <div className="dialog__body">
          {error && (
            <div className="alert">
              <strong>操作失败</strong>
              <span>{error}</span>
            </div>
          )}

          <div className="kindpick">
            {KINDS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`kindpick__item${kind === item.value ? ' kindpick__item--active' : ''}`}
                disabled={busy || importing}
                onClick={() => setKind(item.value)}
              >
                <span className="kindpick__label">{item.label}</span>
              </button>
            ))}
          </div>

          <div className="formgrid">
            <label className={`formrow${comfy ? ' formrow--wide' : ''}`}>
              <span>名称</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={comfy ? '本机 ComfyUI' : 'DeepSeek 官方'}
                spellCheck={false}
              />
            </label>

            {!comfy && (
              <label className="formrow">
                <span>模型名称</span>
                <input
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="deepseek-chat"
                  spellCheck={false}
                />
              </label>
            )}
          </div>

          {!comfy && (
            <label className="formrow">
              <span>接口地址</span>
              <input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://api.deepseek.com/v1"
                spellCheck={false}
              />
            </label>
          )}
          {kind === 'video' && (
            <>
              <div className="formrow">
                <span>生成方式</span>
                <div className="kindpick">
                  {VIDEO_BACKENDS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`kindpick__item${videoBackend === item.value ? ' kindpick__item--active' : ''}`}
                      disabled={busy || importing}
                      onClick={() => setVideoBackend(item.value)}
                    >
                      <span className="kindpick__label">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <p className="dialog__note">
                {VIDEO_BACKENDS.find((item) => item.value === videoBackend)?.hint}
              </p>
            </>
          )}
          {kind === 'video' && videoBackend === 'comfy' && (
            <>
              <label className="formrow">
                <span>连接方式</span>
                <select aria-label="ComfyUI 连接方式" value={comfyConnection} onChange={(event) => setComfyConnection(event.target.value as ComfyConnectionMode)} disabled={importing}>
                  <option value="http">HTTP 直连（本机 / 局域网）</option>
                  <option value="ssh">SSH 隧道（远程机器）</option>
                </select>
              </label>
              {comfyConnection === 'http' ? (
                <>
                  <label className="formrow">
                    <span>ComfyUI 地址</span>
                    <input aria-label="ComfyUI 地址" value={comfyUrl} onChange={(event) => setComfyUrl(event.target.value)} placeholder="http://127.0.0.1:8188" spellCheck={false} disabled={importing} />
                  </label>
                  <p className="dialog__note">ComfyUI 与 Starmix 在同一台电脑时，填写浏览器能访问的地址即可，无需 SSH 密钥或 API Key。连接另一台电脑时，填写那台电脑可访问的局域网地址。</p>
                </>
              ) : (
                <>
                  <label className="formrow">
                    <span>SSH 地址</span>
                    <input aria-label="ComfyUI SSH 地址" value={comfySshHost} onChange={(event) => setComfySshHost(event.target.value)} placeholder="user@host 或 user@host:端口" spellCheck={false} disabled={importing} />
                  </label>
                  <p className="dialog__note">使用 SSH 密钥连接远程机器，通过隧道访问该机器的 ComfyUI 8188 端口。</p>
                </>
              )}
              <label className="formrow">
                <span>工作流</span>
                <select
                  value={comfyWorkflowId}
                  aria-label="ComfyUI 工作流"
                  disabled={busy || importing}
                  onChange={(event) => setComfyWorkflowId(event.target.value)}
                >
                  <option value="">留空 = 自动挑一个视频工作流</option>
                  {workflows.map((workflow) => (
                    <option key={workflow.id} value={workflow.id}>
                      {workflow.name}（{workflow.kind === 'video' ? '视频' : workflow.kind === 'image' ? '图像' : '类型未知'}）
                    </option>
                  ))}
                </select>
              </label>
              <div className="formrow">
                <span>已有 workflow 文件</span>
                <button type="button" className="btn" disabled={importing || busy || !comfyTarget.trim()} onClick={() => void importWorkflow()}>
                  {importing ? '导入中…' : '导入工作流 JSON'}
                </button>
              </div>
              <p className="dialog__note">先启动 ComfyUI，再选择已下载的 JSON。导入后自动选中；保存服务后，在服务列表点击「测试连接」，并将它设为「当前视频服务」。</p>
              {importNotice && <p className="dialog__note" role="status">{importNotice}</p>}
              {workflows.length === 0 && (
                <p className="dialog__note">
                  还没有工作流，点击上面的「导入工作流 JSON」选择已下载的文件。
                </p>
              )}
            </>
          )}
          {kind === 'video' && (
            <label className="formrow">
              <span>单次最长秒数</span>
              <input
                value={videoMaxSeconds}
                onChange={(event) => setVideoMaxSeconds(event.target.value)}
                // 线上按模型档位自动判断；本地 ComfyUI 没档位可依，留空按 30 秒
                placeholder={comfy ? '按工作流能跑的长度填，留空 30' : '按模型自动判断'}
                inputMode="numeric"
              />
            </label>
          )}
          {kind !== 'video' || videoBackend === 'api' ? (
            <>
              <label className="formrow">
                <span>API Key</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setClearKey(false);
                  }}
                  placeholder={provider?.hasKey ? `已保存（${provider.keyHint ?? '已配置'}），留空不改` : 'sk-...'}
                  spellCheck={false}
                  disabled={clearKey}
                />
              </label>
              {provider?.hasKey && (
                <label className="checkline">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(event) => {
                      setClearKey(event.target.checked);
                      if (event.target.checked) setApiKey('');
                    }}
                  />
                  清除已保存的密钥
                </label>
              )}
            </>
          ) : null}

          <button type="button" className="linkbtn formrow__toggle" onClick={() => setAdvanced((v) => !v)}>
            {advanced ? '收起高级参数' : '高级参数（温度、最大输出、超时）'}
          </button>

          {advanced && (
            <div className="formgrid formgrid--three">
              <label className="formrow">
                <span>温度</span>
                <input
                  value={temperature}
                  onChange={(event) => setTemperature(event.target.value)}
                  placeholder="0.2"
                  inputMode="decimal"
                />
              </label>
              <label className="formrow">
                <span>最大输出（tokens）</span>
                <input
                  value={maxTokens}
                  onChange={(event) => setMaxTokens(event.target.value)}
                  placeholder="留空使用任务默认值"
                  inputMode="numeric"
                />
              </label>
              <label className="formrow">
                <span>超时（毫秒）</span>
                <input
                  value={timeoutMs}
                  onChange={(event) => setTimeoutMs(event.target.value)}
                  placeholder="180000"
                  inputMode="numeric"
                />
              </label>
            </div>
          )}

          {!comfy && (
            <p className="dialog__note dialog__note--warn">
              密钥以明文保存在本机文件，不会写进数据库，也不会传给界面；任何能读取你用户目录的程序都能拿到它。
            </p>
          )}
        </div>

        <footer className="dialog__foot">
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" disabled={busy || importing} onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn--primary" disabled={busy || importing} onClick={() => void save()}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
