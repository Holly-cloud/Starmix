import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen, ImageOff, ImagePlus, Play, Upload, Video, X } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';

const KIND_ICON = {
  image: ImagePlus,
  video: Video,
  asset_image: FolderOpen,
  local_image: Upload,
};

export function NodePreview({ node }: { node: CreationCanvasNode }): JSX.Element {
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const Icon = KIND_ICON[node.kind];

  const close = useCallback((): void => {
    setZoomed(null);
    setPlaying(null);
  }, []);

  useEffect(() => {
    if (!zoomed && !playing) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, zoomed, playing]);

  const preview = !node.previewUrl ? (
    <div className="flex aspect-video items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-muted-foreground">
      {node.runs.some((run) => run.status === 'failed') ? <ImageOff className="size-6" /> : <Icon className="size-6" />}
    </div>
  ) : node.kind === 'video' ? (
    <div className="group aspect-video overflow-hidden rounded-md border border-border bg-muted">
      <button
        type="button"
        className="nodrag relative block size-full cursor-pointer"
        aria-label={`播放「${node.title}」`}
        onClick={(event) => {
          event.stopPropagation();
          setPlaying(node.previewUrl);
        }}
      >
        <video className="size-full object-cover" src={node.previewUrl} muted preload="metadata" playsInline />
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity group-hover:opacity-100">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/50 text-white">
            <Play className="size-4 translate-x-px" />
          </span>
        </span>
      </button>
    </div>
  ) : (
    <div className="aspect-video overflow-hidden rounded-md border border-border bg-muted">
      <img
        className="size-full cursor-zoom-in object-cover"
        src={node.previewUrl}
        alt={node.title}
        onClick={(event) => {
          event.stopPropagation();
          setZoomed(node.previewUrl);
        }}
      />
    </div>
  );

  return (
    <>
      {preview}
      {zoomed &&
        createPortal(
          <div
            className="creation-preview-overlay fixed inset-0 z-[100] flex items-center justify-center p-10"
            onClick={close}
          >
            <img className="max-h-[84vh] max-w-[88vw] rounded-lg shadow-2xl" src={zoomed} alt={node.title} />
            <Button
              variant="secondary"
              size="icon"
              className="absolute right-6 top-6 size-8 rounded-full"
              aria-label="关闭大图"
              onClick={close}
            >
              <X className="size-4" />
            </Button>
          </div>,
          document.body,
        )}
      {playing &&
        createPortal(
          <div
            className="creation-preview-overlay creation-preview-overlay--video fixed inset-0 z-[100] flex items-center justify-center p-10"
            onClick={close}
          >
            <video
              data-testid="canvas-video-player"
              className="max-h-[84vh] max-w-[88vw] rounded-lg bg-black shadow-2xl"
              src={playing}
              controls
              autoPlay
              playsInline
              onClick={(event) => event.stopPropagation()}
            />
            <Button
              variant="secondary"
              size="icon"
              className="absolute right-6 top-6 size-8 rounded-full"
              aria-label="关闭播放器"
              onClick={close}
            >
              <X className="size-4" />
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
}
