import type { JSX } from 'react';
import { BookmarkPlus } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCreationCanvas } from '../CreationCanvasContext';
import { textData } from '../model/types';

/** 保存结果：图片存进资产造型，视频绑定到分镜段。 */
export function SavePopover({ node }: { node: CreationCanvasNode }): JSX.Element | null {
  const actions = useCreationCanvas();
  const selectedRun = node.runs.find((run) => run.id === node.selectedRunId);
  if (!selectedRun || selectedRun.status !== 'succeeded') return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="nodrag h-7 shrink-0 px-1.5 text-[11px] font-normal text-primary hover:text-primary"
          title="保存结果"
        >
          <BookmarkPlus className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" sideOffset={8} className="w-64 space-y-2 p-2">
        <p className="px-1 text-[11px] text-muted-foreground">保存结果</p>
        {node.kind === 'image' ? (
          <>
            <Select
              value={textData(node, 'saveVersionId') || 'none'}
              onValueChange={(value) => actions.editNode(node.id, { saveVersionId: value === 'none' ? '' : value })}
            >
              <SelectTrigger className="w-full" size="sm">
                <SelectValue placeholder="保存到资产造型…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">保存到资产造型…</SelectItem>
                {actions.versions
                  .filter((version) => !version.isLocked)
                  .map((version) => (
                    <SelectItem key={version.versionId} value={version.versionId}>
                      {version.assetName} · {version.versionLabel}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" className="w-full" onClick={() => actions.saveImage(node)}>
              保存为资产图
            </Button>
          </>
        ) : (
          <>
            <Select
              value={textData(node, 'saveSegmentId') || 'none'}
              onValueChange={(value) => actions.editNode(node.id, { saveSegmentId: value === 'none' ? '' : value })}
            >
              <SelectTrigger className="w-full" size="sm">
                <SelectValue placeholder="选择分镜段…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">选择分镜段…</SelectItem>
                {actions.segments.map((segment) => (
                  <SelectItem key={segment.id} value={segment.id}>
                    第 {segment.episodeSeq} 集 · 段 {segment.seq} · {segment.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" className="w-full" onClick={() => actions.saveVideo(node)}>
              绑定到分镜
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
