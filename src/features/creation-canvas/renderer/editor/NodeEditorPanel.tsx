import type { JSX } from 'react';
import { FolderOpen, ImagePlus, Trash2, Upload, Video } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCreationCanvas } from '../CreationCanvasContext';
import { isGeneratorKind, nodeData } from '../model/types';
import { AssetFields } from './AssetFields';
import { GeneratorToolbar } from './GeneratorToolbar';

const KIND_ICON = {
  image: ImagePlus,
  video: Video,
  asset_image: FolderOpen,
  local_image: Upload,
};

/**
 * 选中节点后浮在节点正下方的编辑面板。
 *
 * 提示词是这里最大的元素；参数配置收在底部的图标栏里，点图标才展开。
 */
export function NodeEditorPanel({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const generator = isGeneratorKind(node.kind);
  const data = nodeData(node);
  const running = node.runs.some((run) => run.status === 'running' || run.status === 'queued');
  const busy = actions.busyNodes.has(node.id);
  const Icon = KIND_ICON[node.kind];

  return (
    <div
      className={`nodrag nopan nowheel w-[340px] rounded-xl border border-border bg-card shadow-lg creation-kind-${node.kind}`}
      data-testid="creation-node-panel"
    >
      <header className="flex items-center gap-2 px-3 py-2.5">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-md"
          style={{ background: 'var(--kind-soft)', color: 'var(--kind-color)' }}
        >
          <Icon className="size-4" />
        </span>
        <Input
          value={String(data.title ?? node.title)}
          maxLength={120}
          aria-label="节点名称"
          onChange={(event) => actions.editNode(node.id, { title: event.target.value })}
          className="h-7 min-w-0 flex-1 border-none bg-transparent px-1 text-sm font-semibold shadow-none focus-visible:border-none focus-visible:ring-0"
        />
        {generator && (
          <Button
            size="sm"
            className="nodrag h-7 shrink-0 px-2.5 text-xs"
            disabled={busy && !running}
            onClick={() => (running ? actions.cancelRun(node) : actions.runNode(node))}
          >
            {running ? '取消' : busy ? '提交中…' : node.runs.length > 0 ? '重跑' : '生成'}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          className="nodrag shrink-0 text-muted-foreground hover:text-destructive"
          disabled={node.runs.length > 0}
          title={node.runs.length > 0 ? '保留生成历史的节点不能删除' : '删除节点'}
          aria-label="删除节点"
          onClick={() => actions.removeNode(node)}
        >
          <Trash2 />
        </Button>
      </header>

      {generator ? (
        <>
          <div className="px-3 pb-2">
            <Textarea
              rows={5}
              maxLength={8000}
              value={String(data.prompt ?? '')}
              placeholder={node.kind === 'image' ? '描述想生成的画面…' : '描述镜头运动、主体动作与氛围…'}
              onChange={(event) => actions.editNode(node.id, { prompt: event.target.value })}
              className="nodrag nowheel min-h-[140px] max-h-[320px] resize-y text-sm"
            />
            <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>提示词 · 8000 字以内</span>
              <span>自动保存</span>
            </div>
          </div>
          <GeneratorToolbar node={node} />
        </>
      ) : (
        <AssetFields node={node} />
      )}
    </div>
  );
}
