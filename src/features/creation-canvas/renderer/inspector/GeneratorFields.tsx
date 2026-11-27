import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useCreationCanvas } from '../CreationCanvasContext';

export function GeneratorFields({ node }: { node: CreationCanvasNode }): JSX.Element {
  const { editNode, providers } = useCreationCanvas();
  const imageProviders = providers.filter((provider) => provider.kind === 'image');
  const videoProviders = providers.filter((provider) => provider.kind === 'video');
  const data = node.data ?? {};
  const providerOptions = node.kind === 'image' ? imageProviders : videoProviders;

  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">生成参数</h3>

      <div className="space-y-1.5">
        <Label htmlFor="creation-node-prompt">提示词</Label>
        <Textarea
          id="creation-node-prompt"
          rows={5}
          maxLength={8000}
          value={String(data.prompt ?? '')}
          placeholder={node.kind === 'image' ? '描述想生成的画面…' : '描述镜头运动、主体动作与氛围…'}
          onChange={(event) => editNode(node.id, { prompt: event.target.value })}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>比例</Label>
          <Select
            value={String(data.aspectRatio ?? '16:9')}
            onValueChange={(value) => editNode(node.id, { aspectRatio: value })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="16:9">16:9</SelectItem>
              <SelectItem value="9:16">9:16</SelectItem>
              <SelectItem value="1:1">1:1</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {node.kind === 'image' ? (
          <div className="space-y-1.5">
            <Label>尺寸</Label>
            <Select
              value={String(data.imageSize ?? '1K')}
              onValueChange={(value) => editNode(node.id, { imageSize: value })}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1K">1K</SelectItem>
                <SelectItem value="2K">2K</SelectItem>
                <SelectItem value="4K">4K</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label>时长</Label>
            <Select
              value={String(data.durationSeconds ?? 5)}
              onValueChange={(value) => editNode(node.id, { durationSeconds: Number(value) })}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[5, 8, 10, 15, 20, 30].map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {seconds} 秒
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {node.kind === 'video' && (
        <div className="space-y-1.5">
          <Label>分辨率</Label>
          <Select
            value={data.resolution ? String(data.resolution) : 'default'}
            onValueChange={(value) => editNode(node.id, { resolution: value === 'default' ? null : value })}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">服务默认</SelectItem>
              <SelectItem value="480p">480p</SelectItem>
              <SelectItem value="720p">720p</SelectItem>
              <SelectItem value="1080p">1080p</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-1.5">
        <Label>生成服务</Label>
        <Select
          value={data.providerId ? String(data.providerId) : 'default'}
          onValueChange={(value) => editNode(node.id, { providerId: value === 'default' ? null : value })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">默认服务</SelectItem>
            {providerOptions.map((provider) => (
              <SelectItem key={provider.id} value={provider.id}>
                {provider.name} · {provider.model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}
