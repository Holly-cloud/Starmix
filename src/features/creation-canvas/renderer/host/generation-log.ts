export const GENERATION_LOG_EVENT = 'starmix:generation-log-open';

export interface GenerationLogOpenDetail {
  requestId: string;
}

/** 画布节点与宿主日志浮窗之间只传请求号，不把主进程路径暴露给节点组件。 */
export function openGenerationLog(requestId: string): void {
  window.dispatchEvent(new CustomEvent<GenerationLogOpenDetail>(GENERATION_LOG_EVENT, {
    detail: { requestId },
  }));
}
