import type { JSX } from 'react';

export type SplitErrorKind = 'gateway-timeout' | 'generic';

export interface SplitErrorInfo {
  kind: SplitErrorKind;
  title: string;
  code: string | null;
  summary: string;
}

export function ErrorNotice({
  errorInfo,
  error,
  retryError,
  retryLabel,
  onOpenSettings,
  onOpenScript,
}: {
  errorInfo: SplitErrorInfo | null;
  error: string | null;
  retryError: () => void;
  retryLabel: string;
  onOpenSettings: () => void;
  onOpenScript?: () => void;
}): JSX.Element {
  return (
    <>
    {errorInfo?.kind === 'gateway-timeout' && (
      <div className="spliterror spliterror--timeout" role="alert" aria-live="polite">
        <span className="spliterror__icon" aria-hidden="true">!</span>
        <div className="spliterror__content">
          <div className="spliterror__title">
            <strong>{errorInfo.title}</strong>
            <span className="spliterror__code">{errorInfo.code}</span>
          </div>
          <p>{errorInfo.summary}</p>
          <div className="spliterror__assurance">
            <span aria-hidden="true">✓</span>
            <span>原文和已有剧本稿未改动，当前拆镜设置也已保留。</span>
          </div>
          <p className="spliterror__hint">可以稍后重试；如果反复发生，去「设置 → 模型服务」提高超时或更换服务。</p>
          <div className="spliterror__actions">
            <button type="button" className="btn btn--primary btn--small" onClick={retryError}>
              {retryLabel}
            </button>
            <button type="button" className="btn btn--ghost btn--small" onClick={onOpenSettings}>
              打开模型服务设置
            </button>
          </div>
          <details className="spliterror__details">
            <summary>查看技术详情</summary>
            <code>{error}</code>
          </details>
        </div>
      </div>
    )}
    {errorInfo?.kind === 'generic' && (
      <div className="alert" role="alert">
        <strong>{errorInfo.title}</strong>
        <span>{errorInfo.summary}</span>
        {/剧本稿/.test(error ?? '') && onOpenScript && (
          <button type="button" className="btn btn--small" onClick={onOpenScript}>
            去「文」转剧本
          </button>
        )}
      </div>
    )}
    </>
  );
}
