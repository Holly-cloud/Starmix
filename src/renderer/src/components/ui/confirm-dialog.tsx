import { useEffect, useRef } from 'react';
import type { JSX } from 'react';

/**
 * 统一确认弹窗：替换原生 window.confirm。
 *
 * 删除类操作把焦点先放在「取消」上，避免回车误删；Esc 与点遮罩都等同取消。
 * 只负责确认这一个决定，文案由调用方给全，不在组件里拼业务规则。
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = '删除',
  cancelLabel = '取消',
  danger = true,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="overlay overlay--confirm" role="presentation" onClick={onCancel}>
      <section
        className="dialog dialog--confirm"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog__head">
          <h3 className="dialog__title">{title}</h3>
        </div>
        <div className="dialog__body">
          <p className="dialog__note">{message}</p>
        </div>
        <div className="dialog__foot">
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={danger ? 'btn btn--danger' : 'btn btn--primary'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
