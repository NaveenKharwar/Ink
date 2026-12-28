import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

const TAP_SLOP_PX = 8;

/**
 * Shared tap-to-reveal controller for contextual overlay controls on touch devices.
 * Distinguishes a genuine tap from scroll/drag gestures and dismisses on outside tap.
 */
export function useTouchReveal(container: RefObject<HTMLElement | null>, enabled = true) {
  const [revealed, setRevealed] = useState(false);
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!revealed) return;
    const hide = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) {
        setRevealed(false);
      }
    };
    document.addEventListener("pointerdown", hide, true);
    return () => document.removeEventListener("pointerdown", hide, true);
  }, [container, revealed]);

  const onPointerDown = enabled
    ? (event: ReactPointerEvent<HTMLElement>) => {
        origin.current = event.pointerType !== "mouse"
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
      }
    : undefined;

  const onPointerCancel = enabled
    ? () => { origin.current = null; }
    : undefined;

  const onPointerUp = enabled
    ? (event: ReactPointerEvent<HTMLElement>) => {
        const start = origin.current;
        origin.current = null;
        if (!start || start.id !== event.pointerId) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < TAP_SLOP_PX) {
          setRevealed((open) => !open);
        }
      }
    : undefined;

  return {
    revealed,
    setRevealed,
    pointerProps: { onPointerDown, onPointerCancel, onPointerUp }
  };
}
