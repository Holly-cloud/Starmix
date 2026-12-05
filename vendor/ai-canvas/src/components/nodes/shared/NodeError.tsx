/**
 * NodeError — 节点报错提示
 *
 * 只展示节点已有错误；再次运行时由生成入口清除，不随时间修改节点状态。
 */
import { Icon } from '@iconify/react';
import { useAppStore } from '../../../store/useAppStore';
import { useT } from '../../../i18n';
import { openGenerationLog } from '@starmix-host/host/generation-log';

export default function NodeError({ nodeId, message }: { nodeId: string; message: string }) {
  const t = useT();
  const requestId = useAppStore((state) => state.nodes.find((node) => node.id === nodeId)?.data.starmixRequestId);

  return (
    <div
      role="alert"
      aria-atomic="true"
      className="node-error nodrag nopan nowheel"
    >
      <Icon className="node-error__icon" icon="lucide:triangle-alert" width={13} height={13} aria-hidden="true" />
      <span className="node-error__message">
        {message}
        {requestId && (
          <button
            type="button"
            className="node-error__log nodrag nopan"
            onClick={(event) => {
              event.stopPropagation();
              openGenerationLog(requestId);
            }}
          >
            {t('日志')}
          </button>
        )}
      </span>
    </div>
  );
}
