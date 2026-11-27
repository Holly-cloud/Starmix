import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useCreationCanvas } from '../CreationCanvasContext';
import { statusLabel } from '../model/types';

function runTone(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'succeeded') return 'default';
  if (status === 'failed') return 'destructive';
  if (status === 'running' || status === 'queued') return 'secondary';
  return 'outline';
}

export function RunHistory({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const runningRun = node.runs.find((run) => run.status === 'running' || run.status === 'queued');
  const currentProgress = runningRun ? actions.progress[runningRun.jobId]?.progress ?? runningRun.progress : null;
  const busy = actions.busyNodes.has(node.id);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">运行</h3>
        <Badge variant="outline" className="text-[10px]">
          {node.runs.length} 次
        </Badge>
      </div>

      <div className="flex items-center gap-2">
        {runningRun ? (
          <Button variant="outline" size="sm" className="w-full" onClick={() => actions.cancelRun(node)}>
            取消生成
          </Button>
        ) : (
          <Button variant="default" size="sm" className="w-full" disabled={busy} onClick={() => actions.runNode(node)}>
            {busy ? '提交中…' : node.runs.length > 0 ? '重新生成' : '运行此节点'}
          </Button>
        )}
        {runningRun && (
          <span className="text-xs text-muted-foreground">
            {currentProgress === null ? '任务已提交' : `${currentProgress}%`}
          </span>
        )}
      </div>
      {runningRun && <Progress value={currentProgress ?? 0} className="h-1.5" />}

      {node.runs.length === 0 ? (
        <p className="text-xs text-muted-foreground">还没有生成结果。</p>
      ) : (
        <div className="space-y-2">
          {node.runs.map((run) => (
            <button
              key={run.id}
              type="button"
              className={`flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors ${
                run.id === node.selectedRunId
                  ? 'border-primary/50 bg-accent/50'
                  : 'border-border bg-card hover:bg-muted/50'
              } ${run.status !== 'succeeded' ? 'opacity-60' : ''}`}
              onClick={() => actions.selectRun(node, run.id)}
              disabled={run.status !== 'succeeded'}
            >
              <span className="size-10 shrink-0 overflow-hidden rounded bg-muted">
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
                  <span className="truncate text-[10px] text-muted-foreground">
                    {new Date(run.createdAt).toLocaleString()}
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                  {run.provider}
                  {run.missing ? ' · 文件缺失' : run.error ? ` · ${run.error}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {run.id === node.selectedRunId ? '●' : '○'}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
