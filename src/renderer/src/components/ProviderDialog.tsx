import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type {
  ComfyWorkflowView,
  ConfigView,
  ProviderKind,
  ProviderView,
  VideoBackend,
} from '../../../shared/contract';
import { messageOf } from '../lib/errors';

const KINDS: Array<{ value: ProviderKind; label: string }> = [
  { value: 'llm', label: 'LLM' },
  { value: 'image', label: '图像' },
  { value: 'video', label: '视频' },
];

/** 视频服务走哪套协议 */
const VIDEO_BACKENDS: Array<{ value: VideoBackend; label: string; hint: string }> = [
  { value: 'api', label: '线上 API', hint: '提交任务后轮询下载，需要 API Key' },
  { value: 'comfy', label: '本地 ComfyUI', hint: '通过 SSH 连到跑着 ComfyUI 的机器，需要 SSH 密钥' },
];

export function ProviderDialog({
  provider,
  onClose,
  onSaved,
}: {
  provider: ProviderView | null;
  onClose: () => void;
  onSaved: (config: ConfigView, message: string) => void;
}): JSX.Element {
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? 'llm');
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
  const [comfySshHost, setComfySshHost] = useState(provider?.params.comfySshHost ?? '');
  const [workflows, setWorkflows] = useState<ComfyWorkflowView[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * 本地 ComfyUI 不用接口地址，也没有线上模型名——
   * 它跑的是工作流，地址填在「SSH 地址」那一栏。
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
          comfySshHost: comfy ? comfySshHost.trim() : null,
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
      <div className="dialog dialog--wide">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">配置中心</div>
            <h2 className="dialog__title">{provider ? '编辑服务' : '添加服务'}</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            关闭
          </button>
        </header>

        <div className="dialog__body">
          {error && (
            <div className="alert">
              <strong>保存失败</strong>
              <span>{error}</span>
            </div>
          )}

          <div className="kindpick">
            {KINDS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`kindpick__item${kind === item.value ? ' kindpick__item--active' : ''}`}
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
                placeholder="DeepSeek 官方"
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
                <span>SSH 地址</span>
                <input
                  value={comfySshHost}
                  onChange={(event) => setComfySshHost(event.target.value)}
                  placeholder="holly@172.20.128.1"
                  spellCheck={false}
                />
              </label>
              <label className="formrow">
                <span>工作流</span>
                <select
                  value={comfyWorkflowId}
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
              {workflows.length === 0 && (
                <p className="dialog__note">
                  还没有工作流。到「设置 → 工作流」导入一份 ComfyUI 工作流。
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
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void save()}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
