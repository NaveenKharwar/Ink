import { useState } from "react";
import type { MarkState } from "../lib/connectionsMark";
import { useWide } from "../lib/layout";
import { ConnectionsMark } from "./ConnectionsMark";

type Props = {
  /** Echoes is open: the mark settles into a tilted accent badge. */
  open: boolean;
  /** Opens the panel, or closes it when it is open. */
  onToggle: () => void;
  /** Compact 36px floating control (with 44px touch area) for Focus mode. */
  compact?: boolean;
};

// The button for Echoes: transparent with a whisper-soft accent border. Orbits in 3D
// continuously when Echoes is hidden on phone/tablet (<1200px) or in Focus mode, and on
// pointer hover; settles immediately on press or when open; respects live Reduce Motion.
export function ConnectionsButton({ open, onToggle, compact = false }: Props) {
  const wide = useWide();
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);

  const state: MarkState = pressed ? "press" : open ? "active" : hovered ? "hover" : "rest";
  const hiddenCue = (compact || !wide) && !open && !pressed;
  const buttonStyle = compact
    ? `pointer-events-auto border bg-surface/95 shadow-[0_2px_8px_rgba(0,0,0,0.08)] hover:bg-surface-hover ${
        open ? "border-accent/25" : "border-accent/15 hover:border-accent/30"
      }`
    : `border bg-transparent hover:bg-surface-hover ${
        open ? "border-accent/25" : "border-accent/12 hover:border-accent/25"
      }`;

  return (
    <span className="relative">
      <button
        type="button"
        aria-label="Show echoes"
        aria-pressed={open}
        title={open ? "Hide echoes" : "Show echoes"}
        data-tether="mark"
        className={`touch-44 relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md p-0 text-ink transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none ${buttonStyle}`}
        onClick={onToggle}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHovered(true);
        }}
        onPointerLeave={() => {
          setHovered(false);
          setPressed(false);
        }}
        onPointerDown={() => setPressed(true)}
        onPointerUp={() => setPressed(false)}
        onPointerCancel={() => setPressed(false)}
        onBlur={() => setPressed(false)}
      >
        <span className="relative flex">
          <ConnectionsMark state={state} hovered={hovered && !pressed} cue={hiddenCue} />
        </span>
      </button>
    </span>
  );
}
