import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCreationCanvas } from '../CreationCanvasContext';
import { textData } from '../model/types';

export function SaveActions({ node }: { node: CreationCanvasNode }): JSX.Element | null {
  const actions = useCreationCanvas();
  const selectedRun = node.runs.find((run) => run.id === node.selectedRunId);
  if (!selectedRun || selectedRun.status !== 'succeeded') return null;

  if (node.kind === 'image') {
    return (
      <section className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">保存结果</h3>
        <Label className="sr-only">保存到资产造型</Label>
        <Select
          value={textData(node, 'saveVersionId') || 'none'}
          onValueChange={(value) => actions.editNode(node.id, { saveVersionId: value === 'none' ? '' : value })}
        >
          <SelectTrigger className="w-full">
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
        <Button variant="outline" size="sm" onClick={() => actions.saveImage(node)}>
          保存为资产图
        </Button>
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">保存结果</h3>
      <Label className="sr-only">绑定到分镜段</Label>
      <Select
        value={textData(node, 'saveSegmentId') || 'none'}
        onValueChange={(value) => actions.editNode(node.id, { saveSegmentId: value === 'none' ? '' : value })}
      >
        <SelectTrigger className="w-full">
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
      <Button variant="outline" size="sm" onClick={() => actions.saveVideo(node)}>
        绑定到分镜
      </Button>
    </section>
  );
}
