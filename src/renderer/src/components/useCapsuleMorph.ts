import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/** 形变起止时的几何：相对 base 的 px 定位 + 圆角，用于 top/left/width/height 插值。 */
export type CapsuleGeometry = {
  left: number;
  top: number;
  width: number;
  height: number;
  radius: number;
};

type Phase = 'measuring' | 'in' | 'open' | 'settled' | 'out';

/** 展开时长与原型一致：520ms；收拢 360ms，外加 60ms 等浏览器落帧后再卸载。 */
const MORPH_IN_MS = 520;
const MORPH_OUT_MS = 360;
const UNMOUNT_GRACE_MS = 60;

function rectIn(element: HTMLElement, base: HTMLElement): CapsuleGeometry {
  const rect = element.getBoundingClientRect();
  const baseRect = base.getBoundingClientRect();
  return {
    left: rect.left - baseRect.left - base.clientLeft,
    top: rect.top - baseRect.top - base.clientTop,
    width: rect.width,
    height: rect.height,
    radius: 999,
  };
}

/**
 * 流体胶囊形变：按动效原型用 top/left/width/height + border-radius 插值，
 * 从触发按钮的矩形精确展开到面板的最终矩形，圆角 999 → 20。
 *
 * 面板先用最终布局量一次尺寸（measuring），再落回按钮矩形，下一帧起过渡。
 * 内容层由调用方按 phase 控制「先形后字」的淡入。
 */
export function useCapsuleMorph({
  openRef,
  triggerRef,
  panelRef,
  targetContainerRef,
}: {
  /** 面板的定位基准，通常是触发按钮与面板的共同祖先 */
  openRef: RefObject<HTMLElement | null>;
  triggerRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  /** 展开终点容器；不给则量面板自身的最终矩形（胶囊内容自适应时用） */
  targetContainerRef?: RefObject<HTMLElement | null>;
}): {
  open: boolean;
  phase: Phase;
  geometry: CapsuleGeometry | null;
  openPanel: () => void;
  closePanel: () => void;
} {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('measuring');
  const [geometry, setGeometry] = useState<CapsuleGeometry | null>(null);
  const targetRef = useRef<CapsuleGeometry | null>(null);
  const closeTimer = useRef<number | null>(null);

  const clearCloseTimer = (): void => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };

  const openPanel = useCallback((): void => {
    clearCloseTimer();
    setOpen(true);
    setGeometry(null);
    setPhase('measuring');
  }, []);

  // 面板已按最终布局渲染（不可见），量出目标矩形后落回按钮矩形
  useLayoutEffect(() => {
    if (!open || phase !== 'measuring') return;
    const base = openRef.current;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    const target = targetContainerRef?.current ?? panel;
    if (!base || !trigger || !target) return;
    targetRef.current = { ...rectIn(target, base), radius: 20 };
    setGeometry(rectIn(trigger, base));
    setPhase('in');
  }, [open, phase, openRef, triggerRef, panelRef, targetContainerRef]);

  // 下一帧再切到目标矩形，让起点真正落帧，过渡才会从按钮位置开始
  useEffect(() => {
    if (!open || phase !== 'in' || !targetRef.current) return;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        setGeometry(targetRef.current);
        setPhase('open');
      });
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [open, phase]);

  // 形变结束后释放固定高度，内容变化时面板可以自然长高
  useEffect(() => {
    if (phase !== 'open') return;
    const timer = window.setTimeout(() => setPhase('settled'), MORPH_IN_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const closePanel = useCallback((): void => {
    if (!open || phase === 'out') return;
    const base = openRef.current;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!base || !trigger) return;
    clearCloseTimer();
    const finish = (): void => {
      setOpen(false);
      setGeometry(null);
      setPhase('measuring');
      triggerRef.current?.focus({ preventScroll: true });
    };
    closeTimer.current = window.setTimeout(finish, MORPH_OUT_MS + UNMOUNT_GRACE_MS);

    const start = rectIn(trigger, base);
    if (phase !== 'settled' || !panel) {
      setGeometry(start);
      setPhase('out');
      return;
    }
    // 已释放高度时 height 是 auto，无法插值：先把当前高度锁成 px，再收拢
    const rect = panel.getBoundingClientRect();
    const baseRect = base.getBoundingClientRect();
    setGeometry({
      left: rect.left - baseRect.left - base.clientLeft,
      top: rect.top - baseRect.top - base.clientTop,
      width: rect.width,
      height: rect.height,
      radius: 20,
    });
    window.requestAnimationFrame(() => {
      setGeometry(start);
      setPhase('out');
    });
  }, [open, phase, openRef, triggerRef, panelRef]);

  useEffect(() => clearCloseTimer, []);

  return { open, phase, geometry, openPanel, closePanel };
}
