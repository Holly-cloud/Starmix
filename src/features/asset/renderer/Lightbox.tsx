import { useEffect } from 'react';
import type { JSX } from 'react';
import type { AssetImageView } from '../../../platform/contract';

interface LightboxProps {
  images: AssetImageView[];
  index: number;
  title: string;
  onIndex: (index: number) => void;
  onClose: () => void;
}

/**
 * 参考图大图查看。Esc 关、点左右切、点遮罩关。
 * 键盘监听挂在 window 上：打开后焦点在遮罩里的按钮上，不依赖某个元素获得焦点。
 */
export function Lightbox({ images, index, title, onIndex, onClose }: LightboxProps): JSX.Element | null {
  const image = images[index];
  const total = images.length;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowLeft' && total > 1) {
        event.preventDefault();
        onIndex((index - 1 + total) % total);
        return;
      }
      if (event.key === 'ArrowRight' && total > 1) {
        event.preventDefault();
        onIndex((index + 1) % total);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, total, onIndex, onClose]);

  // 传进来的下标越界（图片被删掉）时不要渲染一个空框
  if (!image) return null;

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 大图`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="lightbox__bar">
        <span className="lightbox__title">{title}</span>
        {total > 1 && (
          <span className="lightbox__count">
            {index + 1} / {total}
          </span>
        )}
        <button type="button" className="lightbox__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="lightbox__stage">
        {total > 1 && (
          <button
            type="button"
            className="lightbox__nav lightbox__nav--prev"
            aria-label="上一张"
            onClick={() => onIndex((index - 1 + total) % total)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        )}

        <img className="lightbox__img" src={image.url} alt={title} />

        {total > 1 && (
          <button
            type="button"
            className="lightbox__nav lightbox__nav--next"
            aria-label="下一张"
            onClick={() => onIndex((index + 1) % total)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        )}
      </div>

      <footer className="lightbox__foot">
        <span>{image.isPrimary ? '主图' : '参考图'}</span>
        <span>{image.filePath}</span>
      </footer>
    </div>
  );
}
