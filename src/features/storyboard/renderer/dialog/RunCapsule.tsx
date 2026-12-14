import type { JSX, ReactNode, RefObject } from 'react';
import { useCapsuleMorph } from '../../../../renderer/src/components/useCapsuleMorph';

export function StaticRunCapsule({
  runActive,
  runPanelNode,
}: {
  runActive: boolean;
  runPanelNode: ReactNode;
}): JSX.Element {
  return (
    <div className={`splitcapsule splitcapsule--static${runActive ? ' glow' : ''}`}>
      {runActive && (
        <>
          <div className="glow__halo" aria-hidden="true" />
          <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
          <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
        </>
      )}
      <div className="splitcapsule__scroll">
        <div className="splitcapsule__morph">{runPanelNode}</div>
      </div>
    </div>
  );
}

export function MorphRunCapsule({
  capsule,
  capsuleRef,
  runActive,
  runPanelNode,
}: {
  capsule: ReturnType<typeof useCapsuleMorph>;
  capsuleRef: RefObject<HTMLDivElement | null>;
  runActive: boolean;
  runPanelNode: ReactNode;
}): JSX.Element {
  return (
    <div
      ref={capsuleRef}
      className={`splitcapsule splitcapsule--${capsule.phase}${runActive ? ' glow' : ''}`}
      style={capsule.geometry ? {
        left: capsule.geometry.left,
        top: capsule.geometry.top,
        right: 'auto',
        bottom: 'auto',
        width: capsule.geometry.width,
        height: capsule.geometry.height,
        borderRadius: capsule.geometry.radius,
      } : undefined}
    >
      {runActive && (
        <>
          <div className="glow__halo" aria-hidden="true" />
          <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
          <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
        </>
      )}
      <div className="splitcapsule__scroll">
        <div className="splitcapsule__morph">{runPanelNode}</div>
      </div>
    </div>
  );
}
