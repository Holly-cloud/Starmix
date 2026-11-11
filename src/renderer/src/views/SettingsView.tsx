import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type {
  BindingView,
  ConfigView,
  LlmTask,
  ProviderTestResult,
  ProviderView,
  RevealTarget,
  UpdateCacheInfo,
} from '../../../shared/contract';
import { ProviderDialog } from '../components/ProviderDialog';
import { ComfyWorkflowPane } from './ComfyWorkflowPane';
import { UpdatePane } from './UpdatePane';
import { messageOf } from '../lib/errors';
import { comfyConnectionMode } from '../../../shared/comfy-connection';

type Tab = 'providers' | 'bindings' | 'workflows' | 'updates' | 'general';

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'providers', label: '模型服务' },
  { key: 'bindings', label: '用途绑定' },
  { key: 'workflows', label: '工作流' },
  { key: 'updates', label: '更新' },
  { key: 'general', label: '通用' },
];

const KIND_LABEL: Record<ProviderView['kind'], string> = { llm: 'LLM', image: '图像', video: '视频' };

interface BindingDraft {
  providerId: string;
  model: string;
  temperature: string;
}

function buildDrafts(config: ConfigView): Record<string, BindingDraft> {
  const drafts: Record<string, BindingDraft> = {};
  for (const binding of config.bindings) {
    drafts[binding.task] = {
      providerId: binding.providerId ?? '',
      model: binding.overrideModel ?? '',
      temperature: binding.overrideTemperature === null ? '' : String(binding.overrideTemperature),
    };
  }
  return drafts;
}

export function SettingsView({ onBack }: { onBack: () => void }): JSX.Element {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [tab, setTab] = useState<Tab>('providers');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [editing, setEditing] = useState<{ provider: ProviderView | null } | null>(null);
  const [tests, setTests] = useState<Record<string, ProviderTestResult>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** 重置本机数据：确认词要与主进程 core/reset.ts 的 RESET_WORD 一致 */
  const RESET_WORD = '重置';
  const [resetOpen, setResetOpen] = useState(false);
  const [resetWord, setResetWord] = useState('');
  const [resetting, setResetting] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, BindingDraft>>({});
  const [savingBinding, setSavingBinding] = useState<string | null>(null);

  const [cache, setCache] = useState<UpdateCacheInfo | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    const next = await window.starmix.getConfig();
    setConfig(next);
    setDrafts(buildDrafts(next));
  }, []);

  useEffect(() => {
    void refresh().catch(fail);
  }, [refresh, fail]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const runTest = async (providerId: string): Promise<void> => {
    setTesting(providerId);
    setError(null);
    try {
      const result = await window.starmix.testProvider(providerId);
      setTests((prev) => ({ ...prev, [providerId]: result }));
    } catch (cause) {
      fail(cause);
    } finally {
      setTesting(null);
    }
  };

  const videoProviders = config?.providers.filter((provider) => provider.kind === 'video') ?? [];

  const pickVideoProvider = async (providerId: string | null): Promise<void> => {
    setError(null);
    try {
      const next = await window.starmix.setVideoProvider(providerId);
      setConfig(next);
      setDrafts(buildDrafts(next));
      setToast(providerId ? '视频服务已切换' : '已取消选择');
    } catch (cause) {
      fail(cause);
    }
  };

  const removeProvider = async (providerId: string): Promise<void> => {
    if (confirmDelete !== providerId) {
      setConfirmDelete(providerId);
      return;
    }
    try {
      const next = await window.starmix.deleteProvider(providerId);
      setConfig(next);
      setDrafts(buildDrafts(next));
      setConfirmDelete(null);
      setToast('服务已删除');
    } catch (cause) {
      fail(cause);
      setConfirmDelete(null);
    }
  };

  const saveBinding = async (task: LlmTask): Promise<void> => {
    const draft = drafts[task];
    if (!draft) return;
    setSavingBinding(task);
    setError(null);
    try {
      const next = await window.starmix.setBinding({
        task,
        providerId: draft.providerId || null,
        model: draft.model.trim() || null,
        temperature: draft.temperature.trim() === '' ? null : Number(draft.temperature),
      });
      setConfig(next);
      setDrafts(buildDrafts(next));
      setToast('用途绑定已保存');
    } catch (cause) {
      fail(cause);
    } finally {
      setSavingBinding(null);
    }
  };

  const reveal = (target: RevealTarget): void => {
    void window.starmix.revealPath(target).catch(fail);
  };

  // 通用页才显示缓存大小：每次进来重新算，别拿旧数字骗人
  useEffect(() => {
    if (tab !== 'general') return;
    void window.starmix.updateCache().then(setCache).catch(fail);
  }, [tab, fail]);

  const doReset = async (): Promise<void> => {
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      await window.starmix.resetAppData(resetWord.trim());
      setToast('已清空，正在重启…');
      // 主进程会在 200ms 后重启应用，这里不恢复按钮状态，避免用户以为还能再点
    } catch (cause) {
      setError(messageOf(cause));
      setResetting(false);
    }
  };

  const clearCache = async (): Promise<void> => {
    try {
      setCache(await window.starmix.updateCacheClear());
      setToast('更新缓存已清空');
      window.setTimeout(() => setToast(null), 3000);
    } catch (cause) {
      fail(cause);
    }
  };

  const bindingDirty = (binding: BindingView): boolean => {
    const draft = drafts[binding.task];
    if (!draft) return false;
    return (
      draft.providerId !== (binding.providerId ?? '') ||
      draft.model !== (binding.overrideModel ?? '') ||
      draft.temperature !== (binding.overrideTemperature === null ? '' : String(binding.overrideTemperature))
    );
  };

  return (
    <div className="view view--fill">
      <header className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">设置</div>
          <h2>配置中心</h2>
        </div>
        <div className="view__actions">
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            ← 返回
          </button>
        </div>
      </header>

      <div className="settings__tabs" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`settings__tab${tab === item.key ? ' settings__tab--active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {!config ? (
        <div className="placeholder">读取配置…</div>
      ) : (
        <div className="settings__body">
          {config.warnings.length > 0 && (
            <div className="alert alert--warn">
              <strong>配置提示</strong>
              <span>{config.warnings.join(' ')}</span>
            </div>
          )}

          {tab === 'providers' && (
            <section className="settings__pane">
              <div className="settings__panehead">
                <div>
                  <h3>模型服务</h3>
                </div>
                <button type="button" className="btn btn--primary" onClick={() => setEditing({ provider: null })}>
                  添加服务
                </button>
              </div>

              {config.providers.length === 0 ? (
                <div className="empty empty--inline">
                  <div className="empty__title">还没有模型服务</div>
                  <p className="empty__text">
                    资产抽取需要一个大模型。填接口地址、模型名和 API Key 就能用；任何兼容 OpenAI Chat Completions
                    的服务都行。
                  </p>
                  <button type="button" className="btn btn--primary" onClick={() => setEditing({ provider: null })}>
                    添加第一个服务
                  </button>
                </div>
              ) : (
                <div className="providers">
                  {videoProviders.length > 0 && (
                    <label className="formrow formrow--compact">
                      <span>当前视频服务</span>
                      <select
                        value={config.videoProviderId ?? ''}
                        onChange={(event) => void pickVideoProvider(event.target.value || null)}
                      >
                        {videoProviders.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.name}
                            {provider.params.videoBackend === 'comfy' ? '（ComfyUI）' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {config.providers.map((provider) => {
                    const test = tests[provider.id];
                    const isComfy = provider.kind === 'video' && provider.params.videoBackend === 'comfy';
                    return (
                      <article
                        className={`provider${config.videoProviderId === provider.id ? ' provider--active' : ''}`}
                        key={provider.id}
                      >
                        <div className="provider__head">
                          <span className={`kind kind--${provider.kind}`}>{KIND_LABEL[provider.kind]}</span>
                          <span className="provider__name">{provider.name}</span>
                          {provider.kind === 'llm' && (
                            <span className={`dot ${provider.hasKey ? 'dot--ok' : 'dot--warn'}`} />
                          )}
                          <span className="provider__key">
                            {provider.kind === 'llm'
                              ? provider.hasKey
                                ? `密钥 ${provider.keyHint}`
                                : '未配密钥'
                              : isComfy
                                ? comfyConnectionMode(provider.params.comfySshHost) === 'http' ? 'HTTP 直连' : 'SSH 隧道'
                                : provider.hasKey
                                  ? `密钥 ${provider.keyHint}`
                                  : '未配密钥'}
                          </span>
                        </div>

                        <div className="provider__meta">
                          {/* ComfyUI 的地址在 comfySshHost 里，没有接口地址可显示 */}
                          <code>{isComfy ? (provider.params.comfySshHost ?? '') : provider.baseUrl}</code>
                          {!isComfy && <span className="provider__model">{provider.model}</span>}
                        </div>

                        {test && (
                          <div className={`testresult${test.ok ? ' testresult--ok' : ' testresult--bad'}`}>
                            <span>{test.message}</span>
                            {test.detail && <small>{test.detail}</small>}
                          </div>
                        )}

                        <div className="provider__actions">
                          <button
                            type="button"
                            className="btn btn--small"
                            disabled={testing === provider.id || provider.kind === 'image'}
                            onClick={() => void runTest(provider.id)}
                          >
                            {testing === provider.id ? '测试中…' : '测试连接'}
                          </button>
                          <button
                            type="button"
                            className="btn btn--small"
                            onClick={() => setEditing({ provider })}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className={`btn btn--small${confirmDelete === provider.id ? ' btn--danger' : ' btn--ghost'}`}
                            onClick={() => void removeProvider(provider.id)}
                          >
                            {confirmDelete === provider.id ? '确认删除' : '删除'}
                          </button>
                          {confirmDelete === provider.id && (
                            <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(null)}>
                              取消
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {tab === 'bindings' && (
            <section className="settings__pane">
              <div className="settings__panehead">
                <div>
                  <h3>用途绑定</h3>
                </div>
              </div>

              <div className="bindings">
                {config.bindings.map((binding) => {
                  const draft = drafts[binding.task] ?? { providerId: '', model: '', temperature: '' };
                  const dirty = bindingDirty(binding);
                  return (
                    <article className="bindingrow" key={binding.task}>
                      <div className="bindingrow__name">
                        <span>{binding.label}</span>
                        <span className={`tag${binding.implemented ? '' : ' tag--muted'}`}>
                          {binding.implemented ? '已接入' : '待接入'}
                        </span>
                      </div>

                      <div className="bindingrow__fields">
                        <label className="formrow formrow--compact">
                          <span>服务</span>
                          <select
                            value={draft.providerId}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, providerId: event.target.value },
                              }))
                            }
                          >
                            <option value="">跟随默认（{config.providers.find((p) => p.id === config.defaultProviderId)?.name ?? '未设置'}）</option>
                            {config.providers
                              .filter((provider) => provider.kind === 'llm')
                              .map((provider) => (
                                <option key={provider.id} value={provider.id}>
                                  {provider.name}
                                </option>
                              ))}
                          </select>
                        </label>

                        <label className="formrow formrow--compact">
                          <span>覆盖模型</span>
                          <input
                            value={draft.model}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, model: event.target.value },
                              }))
                            }
                            placeholder="留空用服务默认"
                            spellCheck={false}
                          />
                        </label>

                        <label className="formrow formrow--compact formrow--tiny">
                          <span>温度</span>
                          <input
                            value={draft.temperature}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, temperature: event.target.value },
                              }))
                            }
                            placeholder="默认"
                            inputMode="decimal"
                          />
                        </label>

                        <button
                          type="button"
                          className="btn btn--small btn--primary"
                          disabled={!dirty || savingBinding === binding.task}
                          onClick={() => void saveBinding(binding.task)}
                        >
                          {savingBinding === binding.task ? '保存中…' : '保存'}
                        </button>
                      </div>

                      <p className="bindingrow__effective">
                        生效：{binding.providerName ?? '未指定'} · {binding.model ?? '—'}
                        {binding.temperature !== null ? ` · 温度 ${binding.temperature}` : ''}
                      </p>
                    </article>
                  );
                })}
              </div>

              {config.providers.filter((provider) => provider.kind === 'llm').length === 0 && (
                <p className="warnline">还没有 LLM 服务，先去「模型服务」添加一个。</p>
              )}
            </section>
          )}

          {tab === 'workflows' && (
            <ComfyWorkflowPane providers={config.providers} videoProviderId={config.videoProviderId} />
          )}

          {tab === 'updates' && (
            <UpdatePane />
          )}

          {tab === 'general' && (
            <section className="settings__pane">
              <div className="settings__panehead">
                <div>
                  <h3>通用</h3>
                </div>
              </div>

              <div className="paths">
                <div className="pathrow">
                  <span className="pathrow__label">配置文件</span>
                  <code className="pathrow__value">{config.configPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('config')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">密钥文件</span>
                  <code className="pathrow__value">{config.secretsPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('config')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">技能覆盖目录</span>
                  <code className="pathrow__value">{config.skillsPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('skills')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">数据目录</span>
                  <span className="pathrow__value pathrow__value--muted">数据库所在目录</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('data')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">媒体目录</span>
                  <span className="pathrow__value pathrow__value--muted">参考图与生成的视频</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('media')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">程序目录</span>
                  <span className="pathrow__value pathrow__value--muted">卸载程序也在这里</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('app')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">更新缓存</span>
                  <code className="pathrow__value">
                    {cache ? (cache.bytes === 0 ? '空的' : formatBytes(cache.bytes)) : '读取中…'}
                  </code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('cache')}>
                    打开目录
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={!cache || cache.bytes === 0}
                    onClick={() => void clearCache()}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="notice">
                <h4>密钥存储：明文文件</h4>
                <p>
                  这是你选的方式：密钥写在 <code>secrets.json</code>，位于当前用户目录，靠系统账户权限保护；
                  不进数据库，也不传给界面。在 macOS / Linux 上会以 0600 写入，Windows 下这层不等于加密——
                  任何能读取你用户目录的程序都能拿到它。要换成系统加密存储，只需替换这一层，服务与绑定不受影响。
                </p>
              </div>

              <div className="notice notice--danger">
                <h4>重置本机数据</h4>
                <p>
                  清空全部项目与分镜、素材与生成的视频、模型服务与密钥、技能覆盖、导入的工作流和更新缓存。
                  清完自动重启，状态与首次安装一致。<strong>无法撤销。</strong>
                </p>
                <button
                  type="button"
                  className="btn btn--danger btn--small"
                  onClick={() => {
                    setResetWord('');
                    setError(null);
                    setResetOpen(true);
                  }}
                >
                  重置本机数据
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {editing && (
        <ProviderDialog
          provider={editing.provider}
          onClose={() => setEditing(null)}
          onSaved={(next, message) => {
            setConfig(next);
            setDrafts(buildDrafts(next));
            setEditing(null);
            setToast(message);
          }}
        />
      )}

      {resetOpen && (
        <div className="overlay" role="presentation">
          <section className="dialog dialog--reset" role="dialog" aria-modal="true" aria-label="重置本机数据">
            <div className="dialog__head">
              <h3 className="dialog__title">重置本机数据</h3>
            </div>
            <div className="dialog__body">
              <p className="dialog__note">
                将删除：项目与分镜、素材与生成的视频、模型服务与密钥、技能覆盖、导入的工作流、更新缓存。
                删完应用会自动重启，回到刚装好的状态，<strong>无法撤销</strong>。
              </p>
              <label className="formrow">
                <span>输入「{RESET_WORD}」确认</span>
                <input
                  value={resetWord}
                  onChange={(event) => setResetWord(event.target.value)}
                  placeholder={RESET_WORD}
                  autoFocus
                  spellCheck={false}
                />
              </label>
              {error && (
                <div className="alert">
                  <strong>重置失败</strong>
                  <span>{error}</span>
                </div>
              )}
            </div>
            <div className="dialog__foot">
              <button type="button" className="btn" disabled={resetting} onClick={() => setResetOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={resetWord.trim() !== RESET_WORD || resetting}
                onClick={() => void doReset()}
              >
                {resetting ? '正在清空…' : '清空并重启'}
              </button>
            </div>
          </section>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/** 缓存大小：只给一位小数，超过 1GB 就别再精确到 KB 了 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
