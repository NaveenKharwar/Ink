import { useEffect, useRef } from "react";
import {
  BAYER_4X4,
  HALFTONE_FRAME_MS,
  clampByte,
  inkReveal,
  loadCachedImage,
  quantizeChannel
} from "../lib/halftone";
import { useMediaQuery } from "../lib/useMediaQuery";
import { usePageHidden } from "../lib/usePageHidden";

const ART_W = 1672;
const ART_H = 941;
const LOOP_RATIO = 0.8445;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

function packRgb(r: number, g: number, b: number): number {
  return LITTLE_ENDIAN
    ? (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
}

const PAPER_BG = packRgb(235, 227, 208);

type LoadedSky = {
  sky: HTMLImageElement;
  cloudsFar: HTMLImageElement;
  cloudsMain: HTMLImageElement;
  rooftop: HTMLImageElement;
};

let skyPromise: Promise<LoadedSky> | null = null;

function loadSkyPlates(): Promise<LoadedSky> {
  if (!skyPromise) {
    skyPromise = Promise.all([
      loadCachedImage("/sign-in/sky-plate-matched.webp"),
      loadCachedImage("/sign-in/clouds-far-loop.webp"),
      loadCachedImage("/sign-in/clouds-main-loop.webp"),
      loadCachedImage("/sign-in/rooftop.webp")
    ])
      .then(([sky, cloudsFar, cloudsMain, rooftop]) => ({ sky, cloudsFar, cloudsMain, rooftop }))
      .catch((err) => {
        skyPromise = null;
        throw err;
      });
  }
  return skyPromise;
}

/**
 * Variation B (Halftone Consistency): renders Ink's unmodified rooftop cat and drifting
 * cloud layers live through the exact 4x4 Bayer pixel-halftone matrix used by Onboarding.
 */
export function HalftoneSkyCoverPlate({ paused }: { paused: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const elapsedRef = useRef(0);
  const revealOnMount = useRef(!paused);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hidden = usePageHidden();
  const pausedRef = useRef(paused);
  const hiddenRef = useRef(hidden);
  const reducedRef = useRef(reducedMotion);
  pausedRef.current = paused;
  hiddenRef.current = hidden;
  reducedRef.current = reducedMotion;

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let obs: ResizeObserver | null = null;
    let previousTick: number | undefined;
    let sampleTime = -Infinity;
    let laterTime = -Infinity;
    // Rasterize at the print cadence and blend the two neighbouring frames on refresh.
    let earlier = document.createElement("canvas");
    let later = document.createElement("canvas");
    let rasterBuffer: ImageData | null = null;
    let rasterPixels: Uint32Array | null = null;

    let cols = 0;
    let rows = 0;
    let width = 0;
    let height = 0;
    let cell = 4;
    let dpr = 1;
    let sampleCanvas: HTMLCanvasElement | null = null;
    let sctx: CanvasRenderingContext2D | null = null;

    function measure(): boolean {
      const host = hostRef.current;
      const canvas = canvasRef.current;
      if (!host || !canvas) return false;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (sctx && width === host.clientWidth && height === host.clientHeight && dpr === nextDpr) return false;
      width = host.clientWidth;
      height = host.clientHeight;
      if (width < 16 || height < 16) return false;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      for (const frame of [earlier, later]) {
        frame.width = canvas.width;
        frame.height = canvas.height;
      }
      rasterBuffer = new ImageData(canvas.width, canvas.height);
      rasterPixels = new Uint32Array(rasterBuffer.data.buffer);
      sampleTime = -Infinity;
      laterTime = -Infinity;
      cell = width < 420 ? 3.5 : 4.0;
      cols = Math.max(24, Math.ceil(width / cell));
      rows = Math.max(24, Math.ceil(height / cell));
      sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = cols;
      sampleCanvas.height = rows;
      sctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
      return Boolean(sctx);
    }

    function draw(plates: LoadedSky, elapsedMs: number, canvas: HTMLCanvasElement, reveal: boolean) {
      if (!sctx || !rasterBuffer || !rasterPixels) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const s = Math.max(cols / ART_W, rows / ART_H);
      const drawW = ART_W * s;
      const drawH = ART_H * s;
      const anchorX = width < 640 ? 0.17 : 0.2;
      const anchorY = width < 640 ? 0.68 : 0.56;
      const dx = -(drawW - cols) * anchorX;
      const dy = -(drawH - rows) * anchorY;

      const elapsed = elapsedMs / 1000;
      const farShift = ((elapsed / 420) % 1) * drawW * LOOP_RATIO;
      const mainShift = ((elapsed / 260) % 1) * drawW * LOOP_RATIO;

      sctx.clearRect(0, 0, cols, rows);
      sctx.drawImage(plates.sky, dx, dy, drawW, drawH);

      sctx.save();
      sctx.globalCompositeOperation = "lighter";
      sctx.globalAlpha = 0.55;
      sctx.drawImage(plates.cloudsFar, dx + farShift, dy, drawW, drawH);
      sctx.drawImage(plates.cloudsFar, dx + farShift - drawW * LOOP_RATIO, dy, drawW, drawH);
      sctx.globalAlpha = 0.72;
      sctx.drawImage(plates.cloudsMain, dx + mainShift, dy, drawW, drawH);
      sctx.drawImage(plates.cloudsMain, dx + mainShift - drawW * LOOP_RATIO, dy, drawW, drawH);
      sctx.restore();

      sctx.drawImage(plates.rooftop, dx, dy, drawW, drawH);

      const data = sctx.getImageData(0, 0, cols, rows).data;
      const cw = canvas.width;
      const ch = canvas.height;
      rasterPixels.fill(PAPER_BG);

      const dotSize = Math.max(1.8, cell * 0.82);
      const inset = (cell - dotSize) * 0.5;
      const levels = 7;
      const spread = 34;
      const progress = reveal ? inkReveal(elapsedMs) : 1;

      for (let r = 0; r < rows; r++) {
        const bRow = BAYER_4X4[r & 3]!;
        const py0 = Math.max(0, Math.round((r * cell + inset) * dpr));
        const py1 = Math.min(ch, Math.round((r * cell + inset + dotSize) * dpr));
        if (py0 >= py1) continue;
        for (let c = 0; c < cols; c++) {
          const i = (r * cols + c) * 4;
          let r0 = data[i]!;
          let g0 = data[i + 1]!;
          let b0 = data[i + 2]!;
          if (progress < 1) {
            const diagonal = (c / cols) * 0.42 + (r / rows) * 0.58;
            const threshold = bRow[c & 3]! / 16;
            const local = (progress * 1.48 - diagonal * 0.62) / 0.86;
            if (local <= threshold * 0.85) continue;
            const ink = Math.min(1, Math.max(0, (local - threshold * 0.35) * 1.55));
            r0 = 235 + (r0 - 235) * ink;
            g0 = 227 + (g0 - 227) * ink;
            b0 = 208 + (b0 - 208) * ink;
          }
          const avg = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
          const sat = 1.1;
          const bayer = bRow[c & 3]! / 16 - 0.5;
          const rq = quantizeChannel(clampByte(avg + (r0 - avg) * sat), bayer, levels, spread);
          const gq = quantizeChannel(clampByte(avg + (g0 - avg) * sat), bayer, levels, spread);
          const bq = quantizeChannel(clampByte(avg + (b0 - avg) * sat), bayer, levels, spread);
          const color = packRgb(rq, gq, bq);
          const px0 = Math.max(0, Math.round((c * cell + inset) * dpr));
          const px1 = Math.min(cw, Math.round((c * cell + inset + dotSize) * dpr));
          for (let py = py0; py < py1; py++) {
            const rowStart = py * cw;
            rasterPixels.fill(color, rowStart + px0, rowStart + px1);
          }
        }
      }
      ctx.putImageData(rasterBuffer, 0, 0);
    }

    function paint(plates: LoadedSky) {
      const canvas = canvasRef.current;
      if (!canvas || !sctx) return;
      if (reducedRef.current) {
        draw(plates, 0, canvas, false);
        return;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const elapsed = elapsedRef.current;
      const time = Math.floor(elapsed / HALFTONE_FRAME_MS) * HALFTONE_FRAME_MS;
      const blend = (elapsed - time) / HALFTONE_FRAME_MS;
      if (time !== sampleTime) {
        if (time === laterTime) {
          [earlier, later] = [later, earlier];
          laterTime = -Infinity;
        } else {
          draw(plates, time, earlier, revealOnMount.current);
          laterTime = -Infinity;
        }
        sampleTime = time;
      }
      ctx.drawImage(earlier, 0, 0);
      if (blend > 0) {
        const nextTime = time + HALFTONE_FRAME_MS;
        if (laterTime !== nextTime) {
          draw(plates, nextTime, later, revealOnMount.current);
          laterTime = nextTime;
        }
        ctx.globalAlpha = blend;
        ctx.drawImage(later, 0, 0);
        ctx.globalAlpha = 1;
      }
    }

    loadSkyPlates().then((plates) => {
      if (cancelled) return;
      const start = () => {
        if (cancelled) return;
        if (measure()) paint(plates);

        const tick = (now: number) => {
          if (cancelled || pausedRef.current || hiddenRef.current || reducedRef.current) return;
          elapsedRef.current += now - (previousTick ?? now);
          previousTick = now;
          paint(plates);
          rafId = requestAnimationFrame(tick);
        };
        if (!pausedRef.current && !hiddenRef.current && !reducedRef.current) {
          rafId = requestAnimationFrame(tick);
        }
        const host = hostRef.current;
        if (host) {
          obs = new ResizeObserver(() => {
            if (measure()) paint(plates);
          });
          obs.observe(host);
        }
      };
      rafId = requestAnimationFrame(start);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      obs?.disconnect();
    };
  }, [paused, hidden, reducedMotion]);

  return (
    <div ref={hostRef} className="h-full w-full overflow-hidden bg-[#ebe3d0]">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Pixel-halftone rendering of Ink's rooftop cat and drifting twilight clouds"
        className="block h-full w-full"
      />
    </div>
  );
}
