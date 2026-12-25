import { useEffect, useRef, useState } from "react";
import { loadCachedImage } from "../lib/halftone";
import type { Scheme } from "../lib/theme";

const SRC_W = 1672;
const SRC_H = 941;

// Ordered from densest ink glyph to open air for light grounds, reversed for dark espresso ground.
const RAMP_LIGHT = "@#%$S80ox+*:-. ";
const RAMP_DARK = " .:-*+xo08S$%#@";

type LoadedPlates = {
  sky: HTMLImageElement;
  clouds: HTMLImageElement;
  rooftop: HTMLImageElement;
};

let cachedPlatesPromise: Promise<LoadedPlates> | null = null;

function loadSignInPlates(): Promise<LoadedPlates> {
  if (!cachedPlatesPromise) {
    cachedPlatesPromise = Promise.all([
      loadCachedImage("/sign-in/sky-plate-matched.webp"),
      loadCachedImage("/sign-in/clouds-main-loop.webp"),
      loadCachedImage("/sign-in/rooftop.webp")
    ]).then(([sky, clouds, rooftop]) => ({ sky, clouds, rooftop }));
  }
  return cachedPlatesPromise;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function boostSaturation(r: number, g: number, b: number, factor: number): [number, number, number] {
  const avg = 0.299 * r + 0.587 * g + 0.114 * b;
  return [
    clampByte(avg + (r - avg) * factor),
    clampByte(avg + (g - avg) * factor),
    clampByte(avg + (b - avg) * factor)
  ];
}

function mixRgb(
  r: number,
  g: number,
  b: number,
  tr: number,
  tg: number,
  tb: number,
  t: number
): [number, number, number] {
  return [
    clampByte(r + (tr - r) * t),
    clampByte(g + (tg - g) * t),
    clampByte(b + (tb - b) * t)
  ];
}

type Props = {
  scheme: Scheme;
};

/**
 * Decorative typographic halftone header adapted live from Ink's unmodified login
 * sky, sunset clouds, and rooftop cat plates. Combines a whisper-soft colour wash
 * with crisp coloured monospace glyphs that dissolve completely into the active
 * scheme ground above the header text so contrast stays untouched.
 */
export function AsciiSkyHeader({ scheme }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let rafId = 0;
    let renderToken = 0;

    function render(plates: LoadedPlates) {
      const token = ++renderToken;
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width < 16 || height < 16) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const narrow = width < 640;
      const cellW = narrow ? 6.8 : 6.4;
      const cellH = narrow ? 9.4 : 8.8;
      const cols = Math.max(24, Math.ceil(width / cellW));
      const rows = Math.max(6, Math.ceil(height / cellH));

      const targetAspect = width / height;
      const srcH = narrow ? 395 : 355;
      const srcW = Math.min(SRC_W, Math.max(640, Math.round(srcH * targetAspect)));
      const catCenterX = 386;
      const desiredCatRatio = narrow ? 0.28 : 0.21;
      const srcX = Math.max(0, Math.min(SRC_W - srcW, Math.round(catCenterX - srcW * desiredCatRatio)));
      const srcY = narrow ? 490 : 478;
      const scaleX = (plates.sky.naturalWidth || SRC_W) / SRC_W;
      const scaleY = (plates.sky.naturalHeight || SRC_H) / SRC_H;
      const cropX = srcX * scaleX;
      const cropY = srcY * scaleY;
      const cropW = srcW * scaleX;
      const cropH = srcH * scaleY;

      const sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = cols;
      sampleCanvas.height = rows;
      const sctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
      if (!sctx) return;

      sctx.drawImage(plates.sky, cropX, cropY, cropW, cropH, 0, 0, cols, rows);
      sctx.drawImage(plates.clouds, cropX, cropY, cropW, cropH, 0, 0, cols, rows);
      sctx.drawImage(plates.rooftop, cropX, cropY, cropW, cropH, 0, 0, cols, rows);

      const pixels = sctx.getImageData(0, 0, cols, rows).data;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const isNight = scheme === "night";
      const isSaffron = scheme === "saffron";

      ctx.save();
      ctx.globalAlpha = isNight ? 0.14 : isSaffron ? 0.22 : 0.26;
      ctx.filter = "blur(8px) saturate(1.18)";
      ctx.drawImage(sampleCanvas, 0, 0, width, height);
      ctx.restore();

      ctx.font = `600 ${narrow ? 7.2 : 8.4}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.textBaseline = "top";
      ctx.textAlign = "left";

      const ramp = isNight ? RAMP_DARK : RAMP_LIGHT;
      const maxIdx = ramp.length - 1;
      let row = 0;

      // Draw glyph rows in short frame slices so decorative ASCII text never creates a long main-thread task.
      const drawSlice = () => {
        if (cancelled || token !== renderToken) return;
        const start = performance.now();
        for (; row < rows; row++) {
          const vNorm = (row + 0.5) / rows;
          const verticalFade = 1 - smoothstep(0.54, 0.88, vNorm);
          if (verticalFade <= 0.015) continue;

          const yPos = row * cellH;
          for (let col = 0; col < cols; col++) {
            const offset = (row * cols + col) * 4;
            const r0 = pixels[offset]!;
            const g0 = pixels[offset + 1]!;
            const b0 = pixels[offset + 2]!;

            const lum = (0.299 * r0 + 0.587 * g0 + 0.114 * b0) / 255;
            const maxC = Math.max(r0, g0, b0) / 255;
            const minC = Math.min(r0, g0, b0) / 255;
            const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

            let glyphIdx: number;
            if (isNight) {
              const shaped = Math.pow(Math.max(0, Math.min(1, lum * 1.08 - 0.16)), 1.35);
              const energy = Math.min(1, shaped * 0.82 + sat * 0.22);
              glyphIdx = Math.round(energy * maxIdx);
            } else {
              const tone = Math.max(0, Math.min(1, Math.pow(lum, 1.15) - sat * 0.24));
              glyphIdx = Math.round(tone * maxIdx);
            }

            const ch = ramp[Math.max(0, Math.min(maxIdx, glyphIdx))]!;
            if (ch === " ") continue;

            let [r, g, b] = boostSaturation(r0, g0, b0, isNight ? 1.18 : 1.28);

            if (isNight) {
              [r, g, b] = mixRgb(r, g, b, 20, 19, 17, 0.12);
            } else if (isSaffron) {
              [r, g, b] = mixRgb(r, g, b, 68, 46, 28, lum > 0.45 ? 0.14 : 0.04);
            } else {
              [r, g, b] = mixRgb(r, g, b, 56, 52, 74, lum > 0.52 ? 0.12 : 0.02);
            }

            const baseAlpha = narrow
              ? isNight ? 0.62 : isSaffron ? 0.68 : 0.72
              : isNight ? 0.78 : isSaffron ? 0.84 : 0.88;
            const alpha = Number((baseAlpha * verticalFade).toFixed(3));
            ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
            ctx.fillText(ch, col * cellW, yPos);
          }

          if (row + 1 < rows && performance.now() - start >= 12) {
            row++;
            rafId = requestAnimationFrame(drawSlice);
            return;
          }
        }
        if (!cancelled && token === renderToken) setReady(true);
      };

      drawSlice();
    }

    loadSignInPlates()
      .then((plates) => {
        if (cancelled) return;
        rafId = requestAnimationFrame(() => {
          if (cancelled) return;
          rafId = requestAnimationFrame(() => {
            if (cancelled) return;
            render(plates);
          });
          const container = containerRef.current;
          if (!container) return;
          observer = new ResizeObserver(() => {
            cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => render(plates));
          });
          observer.observe(container);
        });
      })
      .catch(() => {
        // Decorative header fails silently to plain scheme ground if plates are unavailable.
      });

    return () => {
      cancelled = true;
      renderToken++;
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [scheme]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="ink-ascii-sky pointer-events-none absolute inset-x-0 top-0 z-0 h-[min(clamp(70px,17vw,126px),13dvh)] overflow-hidden select-none wide:h-[min(clamp(136px,15vw,176px),21dvh)]"
    >
      <canvas
        ref={canvasRef}
        className={`block h-full w-full transition-opacity duration-200 motion-reduce:transition-none ${
          ready ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
}
