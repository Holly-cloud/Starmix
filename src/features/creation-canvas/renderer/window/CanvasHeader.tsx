import type { JSX } from 'react';
import { useReactFlow } from '@xyflow/react';
import { LayoutGrid, Maximize2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export function CanvasHeader({
  projectName,
  canvasName,
  saving,
  dirty,
  runningCount,
  nodeCount,
  edgeCount,
  onAutoLayout,
}: {
  projectName: string;
  canvasName: string;
  saving: boolean;
  dirty: boolean;
  runningCount: number;
  nodeCount: number;
  edgeCount: number;
  onAutoLayout: () => void;
}): JSX.Element {
  const { fitView } = useReactFlow();
  const saveText = saving ? '保存中…' : dirty ? '有未保存修改' : '已保存';

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card/70 px-4 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2.5">
        <svg className="size-6 shrink-0" viewBox="0 0 32 32" aria-hidden="true">
          <path
            d="M16 2.5 L18.6 12.2 L28.5 14.4 L18.6 16.9 L16 26.8 L13.4 16.9 L3.5 14.4 L13.4 12.2 Z"
            fill="var(--primary)"
          />
          <circle cx="25.5" cy="24.5" r="2.1" fill="none" stroke="var(--primary)" strokeWidth="1.2" />
        </svg>
        <div className="min-w-0">
          <div className="truncate text-[11px] text-muted-foreground">{projectName}</div>
          <div className="truncate text-sm font-semibold leading-tight">{canvasName}</div>
        </div>
        <Badge variant={dirty ? 'secondary' : 'outline'} className="ml-1 shrink-0">
          {saveText}
          {runningCount > 0 ? ` · ${runningCount} 个任务运行中` : ''}
        </Badge>
      </div>

      <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5">
        <span className="mr-1 hidden text-xs text-muted-foreground xl:inline">
          {nodeCount} 节点 / {edgeCount} 连线
        </span>

        <Button variant="ghost" size="icon" title="按依赖关系整理布局" onClick={onAutoLayout} disabled={nodeCount < 2}>
          <LayoutGrid />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="适应画布"
          onClick={() => void fitView({ padding: 0.2, duration: 300 })}
          disabled={nodeCount === 0}
        >
          <Maximize2 />
        </Button>
      </div>
    </header>
  );
}
