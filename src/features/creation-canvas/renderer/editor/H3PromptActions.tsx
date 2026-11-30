import { useState } from 'react';
import type { JSX } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { normalizeVideoSettings } from '../../../../platform/video/models.mjs';
import { h3SourceKey } from '../../../../platform/video/h3-prompt-state.mjs';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCreationCanvas } from '../CreationCanvasContext';
import { nodeData } from '../model/types';
import { useEffectiveVideoModel } from './useEffectiveVideoModel';

/**
 * H3 提示词转化：把用户随手写的提示词交给语言模型改写成官方结构。
 *
 * 没转化时是「转化」；转化完成后变成「查看」，点开是只读结果。
 * 原文、时长、画幅或素材一改，结果就标为失效——提交时也会被主进程拦下。
 */
export function H3PromptActions({ node, disabled }: { node: CreationCanvasNode; disabled?: boolean }): JSX.Element {
  const actions = useCreationCanvas();
  const data = nodeData(node);
  const { settings } = useEffectiveVideoModel(node);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const transformed = typeof data.h3Prompt === 'string' ? data.h3Prompt : '';
  const storedFrom = typeof data.h3PromptFrom === 'string' ? data.h3PromptFrom : '';

  const currentKey = ((): string => {
    const normalized = settings
      ? normalizeVideoSettings(settings, {
          durationSeconds: data.durationSeconds ?? 5,
          resolution: data.resolution,
          aspectRatio: data.aspectRatio,
        })
      : null;
    const slots = actions.incomingEdges(node.id).map((edge) => edge.slot ?? 'image');
    return h3SourceKey({
      prompt: String(data.prompt ?? '').trim(),
      durationSeconds: normalized?.durationSeconds ?? Number(data.durationSeconds ?? 5),
      resolution: normalized?.resolution ?? String(data.resolution ?? ''),
      aspectRatio: normalized?.aspectRatio ?? String(data.aspectRatio ?? '16:9'),
      images: slots.filter((slot) => slot === 'image').length,
      audios: slots.filter((slot) => slot === 'audio').length,
      firstFrame: slots.includes('first'),
      lastFrame: slots.includes('last'),
    });
  })();

  const stale = Boolean(transformed) && storedFrom !== currentKey;
  const canTransform = !disabled && !busy && Boolean(String(data.prompt ?? '').trim());

  const run = async (): Promise<void> => {
    if (!canTransform) return;
    setBusy(true);
    try {
      const text = await actions.transformPrompt(node);
      if (text) setOpen(true);
    } finally {
      setBusy(false);
    }
  };

  if (!transformed) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="nodrag h-6 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
        disabled={!canTransform}
        title={canTransform ? '按 MiniMax H3 官方结构改写提示词' : '先填写提示词'}
        onClick={() => void run()}
      >
        {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
        {busy ? '转化中…' : '转化'}
      </Button>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={`nodrag h-6 gap-1 px-1.5 text-[11px] font-normal hover:text-foreground ${stale ? 'text-[var(--warning)]' : 'text-muted-foreground'}`}
          title={stale ? '提示词或参数变了，需要重新转化' : '查看转化后的提示词'}
        >
          {stale ? <Sparkles className="size-3" /> : <Check className="size-3" />}
          {stale ? '已失效 · 重新转化' : '已转化'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" sideOffset={8} className="w-[340px]">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            实际提交的提示词
            {typeof data.h3PromptVision === 'boolean' && (
              <span className="rounded-sm bg-muted px-1 py-0.5 text-[10px]">
                {data.h3PromptVision ? '已看图' : '未看图'}
              </span>
            )}
          </span>
          {stale && <span className="text-[11px] text-[var(--warning)]">原文或参数已变</span>}
        </div>
        <div className="max-h-[260px] overflow-auto whitespace-pre-wrap break-words rounded-sm bg-muted/50 px-2 py-1.5 text-[11.5px] leading-relaxed">
          {transformed}
        </div>
        <div className="flex items-center justify-end gap-1 pt-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="nodrag h-7 px-2 text-[11px]"
            onClick={() => actions.editNode(node.id, { h3Prompt: null, h3PromptFrom: null, h3PromptAt: null })}
          >
            清除
          </Button>
          <Button size="sm" className="nodrag h-7 px-2.5 text-[11px]" disabled={!canTransform} onClick={() => void run()}>
            {busy ? '转化中…' : '重新转化'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
