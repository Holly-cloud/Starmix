import type { JSX } from 'react';
import { Images, X } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCreationCanvas } from '../CreationCanvasContext';

/** 参考图输入：上游节点拖过来的连线，可以逐条移除。 */
export function ReferenceInputsPopover({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const incoming = actions.incomingEdges(node.id);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title="参考图输入"
        >
          <Images className="size-3.5 shrink-0" />
          <span className="tabular-nums">{incoming.length}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" sideOffset={8} className="w-64">
        <p className="px-2 py-1 text-[11px] text-muted-foreground">参考图输入</p>
        {incoming.length === 0 ? (
          <p className="px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            从图片素材或图片生成节点右侧圆点拖一条线到这里。
          </p>
        ) : (
          incoming.map((edge) => {
            const source = actions.document.nodes.find((item) => item.id === edge.source);
            return (
              <div key={edge.id} className="flex items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-accent">
                <span className="size-8 shrink-0 overflow-hidden rounded bg-muted">
                  {source?.previewUrl && (
                    <img className="size-full object-cover" src={source.previewUrl} alt="" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs">{source?.title ?? '未知节点'}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="nodrag"
                  aria-label="移除输入"
                  onClick={() => actions.removeEdge(edge.id)}
                >
                  <X />
                </Button>
              </div>
            );
          })
        )}
      </PopoverContent>
    </Popover>
  );
}
