import { useEffect, useState } from "react";
import { BASE_CORNERS, isJoined, project3D, type Corner, type MarkState } from "../lib/connectionsMark";
import { useMediaQuery } from "../lib/useMediaQuery";

type Props = {
  state: MarkState;
  hovered?: boolean;
  cue?: boolean;
  size?: number;
  tone?: "accent" | "muted";
};

// The mark for Echoes: three accent ink-drop dots joined by hairline threads.
// Still at rest after a single 2.4s cue when closed or entering Focus mode; on pointer
// hover (when reduced motion is off), the three corners orbit in 3D perspective;
// pressed or open settles at -12°.
export function ConnectionsMark({ state, hovered = false, cue = false, size = 28, tone = "accent" }: Props) {
  const joined = isJoined(state);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const orbiting = (state === "hover" || (hovered && state !== "press") || (cue && !joined)) && !reduced;
  const [corners, setCorners] = useState<readonly [Corner, Corner, Corner]>(BASE_CORNERS);

  useEffect(() => {
    if (!orbiting) {
      setCorners(BASE_CORNERS);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      setCorners(project3D(now - start));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [orbiting]);

  const [a, b, c] = corners;
  const poly = `${a.p[0]},${a.p[1]} ${b.p[0]},${b.p[1]} ${c.p[0]},${c.p[1]}`;
  const path = `M${a.p[0]} ${a.p[1]} L${b.p[0]} ${b.p[1]} L${c.p[0]} ${c.p[1]} Z`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ transformOrigin: "50% 56%" }}
      className={`${tone === "muted" ? "text-ink-muted" : "text-accent"} transition-transform duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        joined ? "-rotate-12" : "rotate-0"
      }`}
    >
      <polygon
        points={poly}
        fill="currentColor"
        className={`transition-opacity duration-300 motion-reduce:transition-none ${
          joined ? "opacity-[0.18]" : hovered ? "opacity-[0.11]" : "opacity-[0.06]"
        }`}
      />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`transition-[opacity,stroke-width] duration-250 motion-reduce:transition-none ${
          joined ? "opacity-100" : hovered ? "opacity-[0.72]" : "opacity-[0.38]"
        }`}
        strokeWidth={joined ? 1.55 : 1.35}
      />
      <g fill="currentColor">
        <circle cx={a.p[0]} cy={a.p[1]} r={a.r} opacity={a.o} />
        <circle cx={b.p[0]} cy={b.p[1]} r={b.r} opacity={b.o} />
        <circle cx={c.p[0]} cy={c.p[1]} r={c.r} opacity={c.o} />
      </g>
    </svg>
  );
}
