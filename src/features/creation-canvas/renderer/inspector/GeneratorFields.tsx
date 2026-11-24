import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { useCreationCanvas } from '../CreationCanvasContext';

export function GeneratorFields({ node }: { node: CreationCanvasNode }): JSX.Element {
  const { editNode, providers } = useCreationCanvas();
  const imageProviders = providers.filter((provider) => provider.kind === 'image');
  const videoProviders = providers.filter((provider) => provider.kind === 'video');
  const data = node.data ?? {};

  return (
    <section className="creation-inspector__section">
      <div className="creation-inspector__section-title">生成参数</div>
      <label className="creation-inspector__field">
        <span>提示词</span>
        <textarea
          rows={5}
          maxLength={8000}
          value={String(data.prompt ?? '')}
          onChange={(event) => editNode(node.id, { prompt: event.target.value })}
          placeholder={node.kind === 'image' ? '描述想生成的画面…' : '描述镜头运动、主体动作与氛围…'}
        />
      </label>
      <div className="creation-inspector__row">
        <label className="creation-inspector__field">
          <span>比例</span>
          <select
            value={String(data.aspectRatio ?? '16:9')}
            onChange={(event) => editNode(node.id, { aspectRatio: event.target.value })}
          >
            <option>16:9</option>
            <option>9:16</option>
            <option>1:1</option>
          </select>
        </label>
        {node.kind === 'image' ? (
          <label className="creation-inspector__field">
            <span>尺寸</span>
            <select
              value={String(data.imageSize ?? '1K')}
              onChange={(event) => editNode(node.id, { imageSize: event.target.value })}
            >
              <option>1K</option>
              <option>2K</option>
              <option>4K</option>
            </select>
          </label>
        ) : (
          <label className="creation-inspector__field">
            <span>时长</span>
            <select
              value={String(data.durationSeconds ?? 5)}
              onChange={(event) => editNode(node.id, { durationSeconds: Number(event.target.value) })}
            >
              {[5, 8, 10, 15, 20, 30].map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds} 秒
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {node.kind === 'video' && (
        <label className="creation-inspector__field">
          <span>分辨率</span>
          <select
            value={String(data.resolution ?? '')}
            onChange={(event) => editNode(node.id, { resolution: event.target.value || null })}
          >
            <option value="">服务默认</option>
            <option>480p</option>
            <option>720p</option>
            <option>1080p</option>
          </select>
        </label>
      )}
      <label className="creation-inspector__field">
        <span>生成服务</span>
        <select
          value={String(data.providerId ?? '')}
          onChange={(event) => editNode(node.id, { providerId: event.target.value || null })}
        >
          <option value="">默认服务</option>
          {(node.kind === 'image' ? imageProviders : videoProviders).map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.name} · {provider.model}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
