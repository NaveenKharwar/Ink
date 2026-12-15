import { useLayoutEffect, useRef, useState } from "react";
import { SkyRoller } from "./SkyRoller";

// The painting's layers are all 1672 x 941.
const ART_W = 1672;
const ART_H = 941;

type Stage = { width: number; height: number; left: number; top: number };

type Props = {
  still: boolean;
  compact: boolean;
  userPaused: boolean;
  onTogglePause: () => void;
};

// The sky: still plate, two cloud layers drifting one way, the rooftop in front.
export function SkyScene({ still, compact, userPaused, onTogglePause }: Props) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);

  useLayoutEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const fit = () => {
      const w = scene.clientWidth;
      const h = scene.clientHeight;
      if (!w || !h) return;
      const s = Math.max(w / ART_W, h / ART_H);
      const width = ART_W * s;
      const height = ART_H * s;
      const anchorX = w < 640 ? 0.16 : w < 1200 ? 0.18 : 0.2;
      const anchorY = w < 1200 ? 0.72 : 0.5;
      setStage({
        width,
        height,
        left: -(width - w) * anchorX,
        top: -(height - h) * anchorY
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(scene);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={sceneRef}
      className={`relative shrink-0 overflow-hidden transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none wide:h-auto wide:shrink wide:grow ${
        still ? "sky-still" : ""
      } ${compact ? "h-[clamp(148px,21dvh,204px)]" : "h-[clamp(196px,27dvh,280px)]"}`}
    >
      <div aria-hidden="true" className="absolute" style={stage ?? { inset: 0 }}>
        <img
          src="/sign-in/sky-plate-matched.webp"
          alt=""
          width={ART_W}
          height={ART_H}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full"
        />
        <div className="sky-track sky-clouds-far">
          <img src="/sign-in/clouds-far-loop.webp" alt="" width={ART_W} height={ART_H} />
          <img src="/sign-in/clouds-far-loop.webp" alt="" width={ART_W} height={ART_H} />
        </div>
        <div className="sky-track sky-clouds-main">
          <img src="/sign-in/clouds-main-loop.webp" alt="" width={ART_W} height={ART_H} />
          <img src="/sign-in/clouds-main-loop.webp" alt="" width={ART_W} height={ART_H} />
        </div>
        <img
          src="/sign-in/rooftop.webp"
          alt=""
          width={ART_W}
          height={ART_H}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full"
        />
      </div>

      {/* Explicit pause/resume control for continuous sky motion */}
      <button
        type="button"
        onClick={onTogglePause}
        aria-pressed={userPaused}
        aria-label={userPaused ? "Resume sky animation" : "Pause sky animation"}
        title={userPaused ? "Resume sky animation" : "Pause sky animation"}
        className="touch-44 absolute top-3 left-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-[rgba(15,18,34,0.48)] text-white/95 backdrop-blur-xs transition-colors duration-150 hover:bg-[rgba(15,18,34,0.72)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white wide:top-4 wide:left-4"
      >
        {userPaused ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l11-6.5-11-6.5z" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        )}
      </button>

      <SkyRoller still={still} />
    </div>
  );
}
