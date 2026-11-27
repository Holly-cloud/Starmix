import type { JSX } from 'react';
import { FolderOpen, ImageOff, ImagePlus, Upload, Video } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';

const KIND_ICON = {
  image: ImagePlus,
  video: Video,
  asset_image: FolderOpen,
  local_image: Upload,
};

export function NodePreview({ node }: { node: CreationCanvasNode }): JSX.Element {
  const Icon = KIND_ICON[node.kind];

  if (!node.previewUrl) {
    return (
      <div className="flex aspect-video items-center justify-center rounded-md border border-dashed border-border bg-muted/40 text-muted-foreground">
        {node.runs.some((run) => run.status === 'failed') ? <ImageOff className="size-6" /> : <Icon className="size-6" />}
      </div>
    );
  }

  return (
    <div className="aspect-video overflow-hidden rounded-md border border-border bg-muted">
      {node.kind === 'video' ? (
        <video
          className="size-full object-cover"
          src={node.previewUrl}
          muted
          preload="metadata"
          playsInline
        />
      ) : (
        <img className="size-full object-cover" src={node.previewUrl} alt={node.title} />
      )}
    </div>
  );
}
