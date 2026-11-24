import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';

export function NodePreview({ node }: { node: CreationCanvasNode }): JSX.Element {
  if (!node.previewUrl) {
    return (
      <div className="creation-flow-node__preview creation-flow-node__preview--empty">
        <span>{node.kind === 'video' ? '尚未生成视频' : node.kind === 'image' ? '尚未生成图片' : '图片缺失'}</span>
      </div>
    );
  }
  if (node.kind === 'video') {
    return (
      <div className="creation-flow-node__preview creation-flow-node__preview--video">
        <video src={node.previewUrl} muted playsInline preload="metadata" />
        <span className="creation-flow-node__play" aria-hidden="true">▶</span>
      </div>
    );
  }
  return (
    <div className="creation-flow-node__preview">
      <img src={node.previewUrl} alt={node.title} />
    </div>
  );
}
