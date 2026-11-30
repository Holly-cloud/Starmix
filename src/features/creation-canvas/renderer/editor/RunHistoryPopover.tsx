import type { JSX } from 'react';
import { History } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { useCreationCanvas } from '../CreationCanvasContext';
import { statusLabel } from '../model/types';

function runTone(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'succeeded') return 'default';
  if (status === 'failed') return 'destructive';
  if (status === 'running' || status === 'queued') return 'secondary';
  return 'outline';
}

/** 运行历史：历次生成结果，点一条切换当前结果。 */
export function RunHistoryPopover({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const runningRun = node.runs.find((run) => run.status === 'running' || run.status === 'queued');
  const currentProgress = runningRun ? actions.progress[runningRun.jobId]?.progress ?? runningRun.progress : null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 gap-1 px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground"
          title="运行历史"
        >
          <History className="size-3.5 shrink-0" />
          <span className="tabular-nums">{node.runs.length}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" sideOffset={8} className="w-72">
        <p className="px-2 py-1 text-[11px] text-muted-foreground">运行历史</p>
        {runningRun && (
          <div className="px-2 pb-2">
            <Progress value={currentProgress ?? 0} className="h-1.5" />
          </div>
        )}
        {node.runs.length === 0 ? (
          <p className="px-2 py-1.5 text-[11px] text-muted-foreground">还没有生成结果。</p>
        ) : (
          node.runs.map((run) => (
            <button
              key={run.id}
              type="button"
              className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-surface-hover ${
                run.id === node.selectedRunId ? 'bg-surface-hover/60' : ''
              } ${run.status !== 'succeeded' ? 'opacity-60' : ''}`}
              onClick={() => actions.selectRun(node, run.id)}
              disabled={run.status !== 'succeeded'}
            >
              <span className="size-9 shrink-0 overflow-hidden rounded bg-muted">
                {run.fileUrl &&
                  (node.kind === 'video' ? (
                    <video className="size-full object-cover" src={run.fileUrl} muted preload="metadata" />
                  ) : (
                    <img className="size-full object-cover" src={run.fileUrl} alt="" />
                  ))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <Badge variant={runTone(run.status)} className="text-[9px]">
                    {statusLabel(run.status)}
                  </Badge>
                  <span className="text-[9.5px] text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</span>
                </span>
                <span className="mt-0.5 block truncate text-[9.5px] text-muted-foreground">
                  {run.provider}
                  {run.missing ? ' · 文件缺失' : run.error ? ` · ${run.error}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{run.id === node.selectedRunId ? '●' : '○'}</span>
            </button>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}
