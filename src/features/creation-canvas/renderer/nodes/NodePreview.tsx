import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen, ImageOff, ImagePlus, Upload, Video, X } from 'lucide-react';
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
  const Icon = KIND_ICON[node.kind];

  useEffect(() => {
    if (!zoomed) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setZoomed(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  const preview = !node.previewUrl ? (
    <div className="flex aspect-video items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-muted-foreground">
      {node.runs.some((run) => run.status === 'failed') ? <ImageOff className="size-6" /> : <Icon className="size-6" />}
    </div>
  ) : node.kind === 'video' ? (
    <div className="aspect-video overflow-hidden rounded-md border border-border bg-muted">
      <video
        className="size-full object-cover"
        src={node.previewUrl}
        muted
        preload="metadata"
        playsInline
      />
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
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-10 backdrop-blur-sm"
            onClick={() => setZoomed(null)}
          >
            <img className="max-h-[84vh] max-w-[88vw] rounded-lg shadow-2xl" src={zoomed} alt={node.title} />
            <Button
              variant="secondary"
              size="icon"
              className="absolute right-6 top-6 size-8 rounded-full"
              aria-label="关闭大图"
              onClick={() => setZoomed(null)}
            >
              <X className="size-4" />
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
}
