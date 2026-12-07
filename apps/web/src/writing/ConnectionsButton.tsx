import { useEffect, useRef, useState } from "react";
import { ORBIT_PERIOD_MS, type MarkState } from "../lib/connectionsMark";
import { ConnectionsMark } from "./ConnectionsMark";

type Props = {
  /** Echoes is open: the mark settles into a tilted accent badge. */
  open: boolean;
  /** Opens the panel, or closes it when it is open. */
  onToggle: () => void;
  /** Compact 36px floating control (with 44px touch area) for Focus mode. */
  compact?: boolean;
};

// The button for Echoes: soft accent pill when closed so it draws attention without
// competing with writing. Plays one 2.4s 3D cue when closed or entering Focus mode,
// orbits in 3D on pointer hover, settles immediately on press, and uses the focus-visible
// ring for keyboard focus.
export function ConnectionsButton({ open, onToggle, compact = false }: Props) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [cueing, setCueing] = useState(!open);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (open) {
      setCueing(false);
      wasOpen.current = true;
      return;
    }
    if (wasOpen.current || compact) {
      setCueing(true);
    }
    wasOpen.current = false;
  }, [open, compact]);

  useEffect(() => {
    if (!cueing) return;
    const timer = window.setTimeout(() => setCueing(false), ORBIT_PERIOD_MS);
    return () => window.clearTimeout(timer);
  }, [cueing]);

  const state: MarkState = pressed ? "press" : open ? "active" : hovered ? "hover" : "rest";
  const pillClass = open
    ? compact
      ? "border-accent/35 bg-surface/95 shadow-[0_2px_8px_rgba(0,0,0,0.08)] hover:bg-surface-hover"
      : "border-accent/30 bg-accent/15 hover:bg-accent/20"
    : compact
      ? "border-accent/30 bg-accent/10 shadow-[0_2px_8px_rgba(0,0,0,0.08)] hover:border-accent/45 hover:bg-accent/15"
      : "border-accent/25 bg-accent/10 hover:border-accent/40 hover:bg-accent/15";

  return (
    <span className="relative">
      <button
        type="button"
        aria-label="Show echoes"
        aria-pressed={open}
        title={open ? "Hide echoes" : "Show echoes"}
        data-tether="mark"
        className={`touch-44 relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border p-0 text-ink transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${
          compact ? "pointer-events-auto" : ""
        } ${pillClass}`}
        onClick={onToggle}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHovered(true);
        }}
        onPointerLeave={() => {
          setHovered(false);
          setPressed(false);
        }}
        onPointerDown={() => {
          setPressed(true);
          setCueing(false);
        }}
        onPointerUp={() => setPressed(false)}
        onPointerCancel={() => setPressed(false)}
        onBlur={() => setPressed(false)}
      >
        <span className="relative flex">
          <ConnectionsMark state={state} hovered={hovered && !pressed} cue={cueing && !pressed && !open} />
        </span>
      </button>
    </span>
  );
}
