import type { JSX } from 'react';
import { X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { useCreationCanvas } from '../CreationCanvasContext';
import { isGeneratorKind, NODE_KIND_LABEL, type CanvasSelection } from '../model/types';
import { AssetFields } from './AssetFields';
import { GeneratorFields } from './GeneratorFields';
import { RunHistory } from './RunHistory';
import { SaveActions } from './SaveActions';

function EmptyInspector({ onClose }: { onClose: () => void }): JSX.Element {
  return (
    <div className="flex h-full flex-col" data-testid="creation-inspector">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">节点详情</div>
          <h2 className="text-sm font-semibold">未选择节点</h2>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={onClose} aria-label="收起详情">
          <X />
        </Button>
      </header>
      <p className="px-4 py-6 text-sm text-muted-foreground">
        在画布上选中一个节点或连线，查看参数、运行历史与保存入口。
      </p>
    </div>
  );
}

export function InspectorPanel({
  selection,
  onClose,
}: {
  selection: CanvasSelection;
  onClose: () => void;
}): JSX.Element {
  const actions = useCreationCanvas();
  const { document } = actions;

  if (!selection) return <EmptyInspector onClose={onClose} />;

  if (selection.type === 'edge') {
    const edge = document.edges.find((item) => item.id === selection.id);
    if (!edge) {
      return (
        <div className="p-4 text-sm text-muted-foreground" data-testid="creation-inspector">
          这条连线已经不存在。
        </div>
      );
    }
    const source = document.nodes.find((node) => node.id === edge.source);
    const target = document.nodes.find((node) => node.id === edge.target);
    return (
      <div className="flex h-full flex-col" data-testid="creation-inspector">
        <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">连线详情</div>
            <h2 className="truncate text-sm font-semibold">
              {source?.title ?? '未知节点'} → {target?.title ?? '未知节点'}
            </h2>
          </div>
          <Button variant="ghost" size="icon" className="size-7" onClick={onClose} aria-label="收起详情">
            <X />
          </Button>
        </header>
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted-foreground">这条连线表示参考图会从上游节点传给下游生成节点。</p>
          <Button variant="destructive" size="sm" onClick={() => actions.removeEdge(edge.id)}>
            删除连线
          </Button>
        </div>
      </div>
    );
  }

  const node = document.nodes.find((item) => item.id === selection.id);
  if (!node) {
    return (
      <div className="p-4 text-sm text-muted-foreground" data-testid="creation-inspector">
        这个节点已经不存在。
      </div>
    );
  }

  const generator = isGeneratorKind(node.kind);
  const incoming = actions.incomingEdges(node.id);
  const data = node.data ?? {};

  return (
    <div className="flex h-full flex-col" data-testid="creation-inspector">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-[10px]">
              {NODE_KIND_LABEL[node.kind]}
            </Badge>
            {node.isStale && (
              <Badge variant="secondary" className="text-[10px]">
                上游已更新
              </Badge>
            )}
          </div>
          <h2 className="mt-1 truncate text-sm font-semibold">{node.title}</h2>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={onClose} aria-label="收起详情">
          <X />
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-4">
          <section className="space-y-2">
            <Label htmlFor="creation-node-title">名称</Label>
            <Input
              id="creation-node-title"
              value={String(data.title ?? node.title)}
              maxLength={120}
              onChange={(event) => actions.editNode(node.id, { title: event.target.value })}
            />
          </section>

          {generator && <GeneratorFields node={node} />}
          {generator && <RunHistory node={node} />}
          {generator && <SaveActions node={node} />}
          {!generator && <AssetFields node={node} />}

          {generator && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">参考图输入</h3>
                <Badge variant="outline" className="text-[10px]">
                  {incoming.length}
                </Badge>
              </div>
              {incoming.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  从图片素材或图片生成节点右侧圆点拖一条线到这里。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {incoming.map((edge) => {
                    const source = document.nodes.find((item) => item.id === edge.source);
                    return (
                      <div
                        key={edge.id}
                        className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-2 py-1.5"
                      >
                        <span className="size-9 shrink-0 overflow-hidden rounded bg-muted">
                          {source?.previewUrl && (
                            <img className="size-full object-cover" src={source.previewUrl} alt="" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs">{source?.title ?? '未知节点'}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label="移除输入"
                          onClick={() => actions.removeEdge(edge.id)}
                        >
                          <X className="size-3" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          <Separator />

          <section className="space-y-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={node.runs.length > 0}
              title={node.runs.length > 0 ? '保留生成历史的节点不能删除' : '删除节点'}
              onClick={() => actions.removeNode(node)}
            >
              删除节点
            </Button>
            {node.runs.length > 0 && (
              <p className="text-xs text-muted-foreground">有生成历史的节点不能删除，结果仍可回看。</p>
            )}
          </section>
        </div>
      </ScrollArea>
    </div>
  );
}
