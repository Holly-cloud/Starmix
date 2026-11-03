import type { JSX } from 'react';
import type { PipelineStep } from '../lib/steps';
import { STATUS_TEXT } from '../lib/steps';

export function StepBar({
  steps,
  onSelect,
}: {
  steps: PipelineStep[];
  onSelect?: (key: PipelineStep['key']) => void;
}): JSX.Element {
  return (
    <ol className="steps">
      {steps.map((step) => {
        const interactive =
          (step.key === 'script' ||
            step.key === 'assets' ||
            step.key === 'shots' ||
            step.key === 'canvas') &&
          Boolean(onSelect);
        return (
          <li key={step.key} className="steps__item">
            <button
              type="button"
              className={`step step--${step.status}${interactive ? ' step--link' : ''}`}
              onClick={interactive ? () => onSelect?.(step.key) : undefined}
              disabled={!interactive}
              title={interactive ? `${step.note}（点击进入）` : step.note}
            >
              <span className="step__glyph" aria-hidden="true">
                {step.name}
              </span>
              <span className="step__top">
                <span className="step__idx">{String(step.index).padStart(2, '0')}</span>
                <span className={`badge badge--${step.status}`}>{STATUS_TEXT[step.status]}</span>
              </span>
              <span className="step__title">{step.name}</span>
              <span className="step__caption">{step.caption}</span>
              <span className="step__foot">
                <span className="step__metric">{step.metric}</span>
                {interactive && <span className="step__go">进入 →</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
