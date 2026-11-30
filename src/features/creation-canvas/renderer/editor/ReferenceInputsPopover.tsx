import type { JSX } from 'react';
import { Images, X } from 'lucide-react';
import type { CreationCanvasEdge, CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCreationCanvas } from '../CreationCanvasContext';

const SLOT_LABEL: Record<NonNullable<CreationCanvasEdge['slot']>, string> = {
  first: '首帧',
  last: '尾帧',
  image: '参考图',
  audio: '参考音频',
};

const SLOT_ORDER: Array<NonNullable<CreationCanvasEdge['slot']>> = ['first', 'last', 'image', 'audio'];

/**
 * 输入素材：按素材位分组，显示每组的用量。
 *
 * 一个视频节点能接几张图、几段音频由模型决定；这里是唯一能看到「还差什么」的地方。
 */
export function ReferenceInputsPopover({
  node,
  limits,
}: {
  node: CreationCanvasNode;
  /** 当前模型能收多少；null = 模型未登记，只显示数量 */
  limits: { images: number; audios: number; firstLastFrame: boolean } | null;
}): JSX.Element {
  const actions = useCreationCanvas();
  const incoming = actions.incomingEdges(node.id);
  const grouped = new Map<string, CreationCanvasEdge[]>();
  for (const edge of incoming) {
    const slot = edge.slot ?? 'image';
    grouped.set(slot, [...(grouped.get(slot) ?? []), edge]);
  }

  const showFrames = Boolean(limits?.firstLastFrame) || grouped.has('first') || grouped.has('last');
  // 参考音频要等 P1 有了音频节点才可能接上；现在列出来只会是个填不了的入口
  const showAudio = grouped.has('audio');
  const slots = SLOT_ORDER.filter((slot) =>
    slot === 'first' || slot === 'last' ? showFrames : slot === 'audio' ? showAudio : true,
  );
  const total = incoming.length;
  const limitOf = (slot: NonNullable<CreationCanvasEdge['slot']>): number | null =>
    slot === 'image' ? (limits?.images ?? null) : slot === 'audio' ? (limits?.audios ?? null) : slot === 'first' || slot === 'last' ? 1 : null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title="输入素材"
        >
          <Images className="size-3.5 shrink-0" />
          <span className="tabular-nums">{total}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" sideOffset={8} className="w-72">
        {incoming.length === 0 ? (
          <p className="px-2 py-1.5 text-[12.5px] leading-relaxed text-foreground">
            从图片素材或图片生成节点右侧圆点拖一条线到这里。
          </p>
        ) : (
          <div className="space-y-1">
            {slots.map((slot) => {
              const edges = grouped.get(slot) ?? [];
              return (
                <div key={slot}>
                  <p className="px-2 py-1 text-[11px] text-muted-foreground">
                    {SLOT_LABEL[slot]} {edges.length}/{limitOf(slot) ?? '—'}
                  </p>
                  {edges.map((edge) => {
                    const source = actions.document.nodes.find((item) => item.id === edge.source);
                    return (
                      <div key={edge.id} className="flex items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-surface-hover">
                        <span className="size-8 shrink-0 overflow-hidden rounded bg-muted">
                          {source?.previewUrl && (
                            <img className="size-full object-cover" src={source.previewUrl} alt="" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{source?.title ?? '未知节点'}</span>
                        <select
                          aria-label="素材位"
                          className="nodrag h-6 shrink-0 rounded border border-border bg-transparent px-1 text-[11px] text-muted-foreground"
                          value={slot}
                          onChange={(event) =>
                            actions.setEdgeSlot(edge.id, event.target.value as CreationCanvasEdge['slot'])
                          }
                        >
                          {(showFrames ? (['first', 'last'] as const) : []).map((value) => (
                            <option key={value} value={value}>
                              {SLOT_LABEL[value]}
                            </option>
                          ))}
                          <option value="image">{SLOT_LABEL.image}</option>
                          {showAudio && <option value="audio">{SLOT_LABEL.audio}</option>}
                        </select>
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
                  })}
                </div>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
