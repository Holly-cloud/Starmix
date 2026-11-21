import type { JSX } from 'react';
import type { EpisodeSummary } from '../../../platform/contract';
import { StepBar } from '../../../renderer/src/components/StepBar';
import type { PipelineStep } from '../../../renderer/src/lib/steps';

export function HomeView({
  episode,
  steps,
  onOpenScript,
  onOpenAssets,
  onOpenShots,
  onOpenCanvas,
}: {
  episode: EpisodeSummary;
  steps: PipelineStep[];
  onOpenScript: () => void;
  onOpenAssets: () => void;
  onOpenShots: () => void;
  onOpenCanvas: () => void;
}): JSX.Element {
  const next = steps.find((step) => step.status !== 'done');

  return (
    <div className="home">
      <section className="hero">
        <div className="hero__main">
          <div className="hero__eyebrow">Episode {String(episode.seq).padStart(2, '0')}</div>
          <h1>{episode.title}</h1>
          <div className="chips">
            <span className="chip">段长 {episode.durationTarget} 秒</span>
            <span className="chip">{episode.aspectRatio}</span>
            <span className="chip">{episode.resolution}</span>
            <span className="chip">{episode.counts.shots} 个镜头</span>
          </div>
        </div>
        <div className="hero__action">
          <button type="button" className="btn btn--primary" onClick={onOpenScript}>
            {episode.has.screenplay ? '编辑剧本' : episode.has.script ? '转成剧本' : '导入剧本'}
          </button>
          <span className="hero__note">{next ? `下一步：${next.name} · ${next.caption}` : '四步均已完成'}</span>
        </div>
      </section>

      <StepBar
        steps={steps}
        onSelect={(key) => {
          if (key === 'script') onOpenScript();
          if (key === 'assets') onOpenAssets();
          if (key === 'shots') onOpenShots();
          if (key === 'canvas') onOpenCanvas();
        }}
      />
    </div>
  );
}
