import { memo } from 'react';
import type { JSX } from 'react';
import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import { Download, FolderOpen, ImagePlus, Trash2, Upload, Video } from 'lucide-react';
import { BaseNode, BaseNodeContent, BaseNodeFooter, BaseNodeHeader, BaseNodeHeaderTitle } from '@/components/base-node';
import { NodeStatusIndicator } from '@/components/node-status-indicator';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useCreationCanvas } from '../CreationCanvasContext';
import { isGeneratorKind, NODE_KIND_LABEL, nodeStatus, type CreationFlowNode } from '../model/types';
import { NodePreview } from './NodePreview';

const KIND_ICON = {
  image: ImagePlus,
  video: Video,
  asset_image: FolderOpen,
  local_image: Upload,
};

function statusText(node: CreationFlowNode['data']['node'], running: boolean, progress: number | null): string {
  if (running) return progress === null ? '生成中' : `${progress}%`;
  if (node.selectedRunId) return '已有结果';
  if (node.runs.some((run) => run.status === 'failed')) return '最近失败';
  return '未生成';
}

export const CreationNode = memo(function CreationNode({
  data,
  selected,
}: NodeProps<CreationFlowNode>): JSX.Element {
  const actions = useCreationCanvas();
  const { node, progress, running } = data;
  const generator = isGeneratorKind(node.kind);
  const incoming = actions.incomingEdges(node.id).length;
  const status = nodeStatus(node, running);
  const busy = actions.busyNodes.has(node.id);
  const Icon = KIND_ICON[node.kind];
  const indicator = running ? 'loading' : status === 'done' ? 'success' : status === 'failed' ? 'error' : 'initial';

  return (
    <>
      <NodeToolbar isVisible={selected} position={Position.Top} offset={8}>
        <Button
          variant="secondary"
          size="icon"
          className="size-7 shadow-sm"
          disabled={node.runs.length > 0}
          title={node.runs.length > 0 ? '有生成历史的节点不能删除' : '删除节点'}
          onClick={() => actions.removeNode(node)}
        >
          <Trash2 />
        </Button>
      </NodeToolbar>

      <NodeStatusIndicator status={indicator} variant="border">
        <BaseNode
          className={cn(
            'creation-node-card w-[288px] gap-0 overflow-hidden p-0',
            `creation-kind-${node.kind}`,
          )}
          data-node-id={node.id}
          data-node-kind={node.kind}
        >
          {generator && (
            <Handle
              type="target"
              position={Position.Left}
              isConnectable={node.kind !== 'video' || incoming === 0}
              aria-label={`${node.title}输入端`}
            />
          )}
          {node.kind !== 'video' && (
            <Handle type="source" position={Position.Right} aria-label={`${node.title}输出端`} />
          )}

          <BaseNodeHeader>
            <span
              className="flex size-7 items-center justify-center rounded-md"
              style={{ background: 'var(--kind-soft)', color: 'var(--kind-color)' }}
            >
              <Icon className="size-4" />
            </span>
            <BaseNodeHeaderTitle className="text-[13px]">
              {NODE_KIND_LABEL[node.kind]}
            </BaseNodeHeaderTitle>
            <Badge
              variant={running ? 'secondary' : status === 'failed' ? 'destructive' : 'outline'}
              className="shrink-0 text-[10px]"
            >
              {statusText(node, running, progress)}
            </Badge>
          </BaseNodeHeader>

          <BaseNodeContent className="px-2.5 pb-2.5">
            <NodePreview node={node} />
            {running && (
              <div className="flex items-center gap-2">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${progress ?? 8}%`,
                      background: 'var(--kind-color)',
                    }}
                  />
                </div>
                <span className="text-[10px] tabular-nums text-muted-foreground">{progress ?? '…'}</span>
              </div>
            )}
          </BaseNodeContent>

          <BaseNodeFooter className="items-stretch gap-1 px-2.5 pb-2.5 pt-2">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium" title={node.title}>
                  {node.title}
                </div>
                <div className="truncate text-[10.5px] text-muted-foreground" title={node.subtitle}>
                  {node.subtitle}
                </div>
              </div>
              {node.previewUrl && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="nodrag size-7 shrink-0"
                  title="下载到系统下载文件夹"
                  aria-label="下载到系统下载文件夹"
                  onClick={() => actions.downloadNode(node)}
                >
                  <Download className="size-3.5" />
                </Button>
              )}
              {generator ? (
                running ? (
                  <Button variant="outline" size="sm" className="nodrag h-7" onClick={() => actions.cancelRun(node)}>
                    取消
                  </Button>
                ) : (
                  <Button
                    variant="default"
                    size="sm"
                    className="nodrag h-7"
                    disabled={busy}
                    onClick={() => actions.runNode(node)}
                  >
                    {busy ? '提交中…' : node.runs.length > 0 ? '重跑' : '生成'}
                  </Button>
                )
              ) : null}
            </div>
            {node.isStale && (
              <span className="self-start rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                上游已更新
              </span>
            )}
          </BaseNodeFooter>
        </BaseNode>
      </NodeStatusIndicator>
    </>
  );
});
