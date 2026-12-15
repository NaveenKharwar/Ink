import { useEffect, useRef, useState } from "react";
import {
  BAYER_4X4,
  HALFTONE_FRAME_MS,
  clampByte,
  loadCachedImage,
  quantizeChannel
} from "../lib/halftone";
import type { Scheme } from "../lib/theme";
import { useMediaQuery } from "../lib/useMediaQuery";
import { usePageHidden } from "../lib/usePageHidden";

const FRAME_INTERVAL_MS = HALFTONE_FRAME_MS;
const REVEAL_MS = 920;

// Deterministic hash for organic mineral-ink stipple noise (stable per pixel coordinate)
function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function lerpRgb(c1: [number, number, number], c2: [number, number, number], t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [lerp(c1[0], c2[0], k), lerp(c1[1], c2[1], k), lerp(c1[2], c2[2], k)];
}

function easeOutCubic(t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - k, 3);
}

const SUBSTRATE_BY_TONE = {
  paper: "#e7e5dc",
  night: "#121318",
  saffron: "#e5d3aa",
  cobalt: "#ebe3d0"
} as const;

const SUBSTRATE_RGB: Record<PlateTone, [number, number, number]> = {
  paper: [231, 229, 220],
  night: [18, 19, 24],
  saffron: [229, 211, 170],
  cobalt: [235, 227, 208]
};

export type PlateTone = keyof typeof SUBSTRATE_BY_TONE;

/**
 * Shared 4x4 Bayer ordered pixel-halftone output pass used by every onboarding plate.
 * Supports an ink-press reveal wave (`reveal`: 0..1) that resolves sparse screen-print
 * stipple into full halftone density across a gentle diagonal sweep.
 */
function renderBayerMatrix(
  ctx: CanvasRenderingContext2D,
  pixels: Uint8ClampedArray,
  cols: number,
  rows: number,
  width: number,
  height: number,
  cell: number,
  tone: PlateTone,
  reveal = 1
) {
  ctx.fillStyle = SUBSTRATE_BY_TONE[tone];
  ctx.fillRect(0, 0, width, height);

  const dotSize = Math.max(2, cell * 0.82);
  const inset = (cell - dotSize) * 0.5;
  const levels = 7;
  const ditherSpread = 34;
  const bg = SUBSTRATE_RGB[tone];
  const revealing = reveal < 0.999;

  for (let row = 0; row < rows; row++) {
    const bayerRow = BAYER_4X4[row & 3]!;
    const y = row * cell + inset;
    const ny = row / rows;
    for (let col = 0; col < cols; col++) {
      const idx = (row * cols + col) * 4;
      let r0 = pixels[idx]!;
      let g0 = pixels[idx + 1]!;
      let b0 = pixels[idx + 2]!;

      const bayerNorm = bayerRow[col & 3]! / 16;

      if (revealing) {
        const nx = col / cols;
        const diag = nx * 0.42 + ny * 0.58;
        const localProgress = Math.max(0, Math.min(1, (reveal * 1.48 - diag * 0.62) / 0.86));
        if (localProgress <= bayerNorm * 0.85) {
          continue;
        }
        const inkMix = Math.min(1, (localProgress - bayerNorm * 0.35) * 1.55);
        r0 = lerp(bg[0], r0, inkMix);
        g0 = lerp(bg[1], g0, inkMix);
        b0 = lerp(bg[2], b0, inkMix);
      }

      const avg = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      const satBoost = 1.12;
      const rSat = clampByte(avg + (r0 - avg) * satBoost);
      const gSat = clampByte(avg + (g0 - avg) * satBoost);
      const bSat = clampByte(avg + (b0 - avg) * satBoost);

      const bayer = bayerNorm - 0.5;
      const r = quantizeChannel(rSat, bayer, levels, ditherSpread);
      const g = quantizeChannel(gSat, bayer, levels, ditherSpread);
      const b = quantizeChannel(bSat, bayer, levels, ditherSpread);

      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(col * cell + inset, y, dotSize, dotSize);
    }
  }
}

type ImagePlateProps = {
  src: string;
  alt: string;
  tone: PlateTone;
  focal?: [number, number];
  active?: boolean;
  paused?: boolean;
  onRoomChange?: (hasRoom: boolean) => void;
  className?: string;
};

/**
 * Renders Step 3's rediscovery artwork through Ink's unified 4x4 Bayer pixel-halftone
 * engine with a diagonal ink-press reveal and whisper-slow ambient ripple drift.
 */
export function PixelPrintPlate({
  src,
  alt,
  tone,
  focal = [0.5, 0.5],
  active = true,
  paused = false,
  onRoomChange,
  className = ""
}: ImagePlateProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [hasRoom, setHasRoom] = useState(true);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hidden = usePageHidden();

  const pausedRef = useRef(paused);
  const activeRef = useRef(active);
  const hiddenRef = useRef(hidden);
  const reducedRef = useRef(reducedMotion);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const revealStartRef = useRef<number>(performance.now());
  const prevActiveRef = useRef(active);

  pausedRef.current = paused;
  activeRef.current = active;
  hiddenRef.current = hidden;
  reducedRef.current = reducedMotion;

  useEffect(() => {
    if (active && !prevActiveRef.current) {
      revealStartRef.current = performance.now();
    }
    prevActiveRef.current = active;
    wakeLoopRef.current?.();
  }, [active, paused, hidden, reducedMotion]);

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let rafId = 0;

    let cachedCols = 0;
    let cachedRows = 0;
    let cachedWidth = 0;
    let cachedHeight = 0;
    let cachedCell = 4;
    let cachedDpr = 1;
    let basePixels: Uint8ClampedArray | null = null;
    let framePixels: Uint8ClampedArray | null = null;

    revealStartRef.current = performance.now();
    let animOrigin = performance.now();
    let lastDraw = 0;

    function rebuildBase(img: HTMLImageElement) {
      const host = hostRef.current;
      const canvas = canvasRef.current;
      if (!host || !canvas) return false;

      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width < 16 || height < 68) {
        if (!cancelled) {
          setHasRoom(false);
          onRoomChange?.(false);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        basePixels = null;
        return false;
      }

      if (!cancelled) {
        setHasRoom(true);
        onRoomChange?.(true);
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const cell = width < 420 ? 3.5 : 4.0;
      const cols = Math.max(24, Math.ceil(width / cell));
      const rows = Math.max(24, Math.ceil(height / cell));

      const imgW = img.naturalWidth || 540;
      const imgH = img.naturalHeight || 720;
      const targetAspect = cols / rows;
      const imgAspect = imgW / imgH;

      let sx = 0;
      let sy = 0;
      let sw = imgW;
      let sh = imgH;
      if (imgAspect > targetAspect) {
        sw = imgH * targetAspect;
        sx = (imgW - sw) * focal[0];
      } else {
        sh = imgW / targetAspect;
        sy = (imgH - sh) * focal[1];
      }

      const sample = document.createElement("canvas");
      sample.width = cols;
      sample.height = rows;
      const sctx = sample.getContext("2d", { willReadFrequently: true });
      if (!sctx) return false;
      sctx.drawImage(img, sx, sy, sw, sh, 0, 0, cols, rows);

      basePixels = sctx.getImageData(0, 0, cols, rows).data;
      framePixels = new Uint8ClampedArray(basePixels.length);
      cachedCols = cols;
      cachedRows = rows;
      cachedWidth = width;
      cachedHeight = height;
      cachedCell = cell;
      cachedDpr = dpr;
      return true;
    }

    function drawFrame(now: number) {
      const canvas = canvasRef.current;
      if (!canvas || !basePixels || !framePixels) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const reduced = reducedRef.current || pausedRef.current;
      const t = (now - animOrigin) / 1000;
      const reveal = reduced ? 1 : easeOutCubic((now - revealStartRef.current) / REVEAL_MS);
      const aspect = cachedCols / cachedRows;
      const inkCobalt: [number, number, number] = [24, 72, 178];

      for (let row = 0; row < cachedRows; row++) {
        const ny = (row + 0.5) / cachedRows;
        for (let col = 0; col < cachedCols; col++) {
          const nx = (col + 0.5) / cachedCols;
          const idx = (row * cachedCols + col) * 4;
          let r = basePixels[idx]!;
          let g = basePixels[idx + 1]!;
          let b = basePixels[idx + 2]!;

          if (!reduced && ny > 0.31) {
            const dx1 = (nx - 0.52) * aspect;
            const dy1 = (ny - 0.62) * 1.55;
            const dist1 = Math.hypot(dx1, dy1);
            const drift = Math.sin(dist1 * 20 - t * 0.95) * 0.5 + 0.5;
            const depthMask = Math.min(1, (ny - 0.31) * 5.2);
            const ambientRipple = drift * depthMask * 0.095;

            const blueLead = Math.max(0, (b - r) / 255);
            const ringBoost = ambientRipple * (0.35 + blueLead * 1.25);
            r = lerp(r, inkCobalt[0], ringBoost * 0.65);
            g = lerp(g, inkCobalt[1], ringBoost * 0.65);
            b = lerp(b, inkCobalt[2], ringBoost * 0.85);
          }

          framePixels[idx] = clampByte(r);
          framePixels[idx + 1] = clampByte(g);
          framePixels[idx + 2] = clampByte(b);
          framePixels[idx + 3] = 255;
        }
      }

      ctx.setTransform(cachedDpr, 0, 0, cachedDpr, 0, 0);
      renderBayerMatrix(ctx, framePixels, cachedCols, cachedRows, cachedWidth, cachedHeight, cachedCell, tone, reveal);
    }

    function tick(now: number) {
      if (cancelled) return;
      rafId = 0;
      const isActive = activeRef.current;
      const isPaused = pausedRef.current;
      const isHidden = hiddenRef.current;
      const isReduced = reducedRef.current;
      const shouldLoop = isActive && !isPaused && !isHidden && !isReduced;
      if (!isActive || isHidden) return;

      if (now - lastDraw >= FRAME_INTERVAL_MS || lastDraw === 0) {
        lastDraw = now;
        drawFrame(now);
      }

      if (shouldLoop) {
        rafId = requestAnimationFrame(tick);
      }
    }

    const wakeLoop = () => {
      if (cancelled || !basePixels) return;
      lastDraw = 0;
      if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };
    wakeLoopRef.current = wakeLoop;

    loadCachedImage(src)
      .then((img) => {
        if (cancelled) return;
        animOrigin = performance.now();
        const host = hostRef.current;
        if (!host) return;
        observer = new ResizeObserver(() => {
          cancelAnimationFrame(rafId);
          rafId = 0;
          if (rebuildBase(img)) {
            // The image can finish decoding while the artwork leaf has no room.
            setReady(true);
            wakeLoop();
          }
        });
        observer.observe(host);
      })
      .catch(() => {
        // Fails gracefully to substrate tone if image cannot decode.
      });

    return () => {
      cancelled = true;
      wakeLoopRef.current = null;
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [src, tone, focal[0], focal[1]]);

  return (
    <div
      ref={hostRef}
      style={{ backgroundColor: hasRoom ? SUBSTRATE_BY_TONE[tone] : "transparent" }}
      className={`h-full w-full overflow-hidden transition-opacity duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        active && hasRoom ? "opacity-100" : "opacity-0"
      } ${className}`}
    >
      <canvas
        ref={canvasRef}
        role={active ? "img" : undefined}
        aria-label={active ? alt : undefined}
        aria-hidden={!active}
        className={`block h-full w-full transition-opacity duration-200 motion-reduce:transition-none ${
          ready ? "opacity-100" : "opacity-0"
        }`}
      />
    </div>
  );
}

export type HorizonChapter = "welcome" | `scheme-${Scheme}`;

const HORIZON_PALETTES: Record<
  HorizonChapter,
  {
    tone: PlateTone;
    skyTop: [number, number, number];
    skyLow: [number, number, number];
    rim: [number, number, number];
    groundTop: [number, number, number];
    groundLow: [number, number, number];
    ink: [number, number, number];
    figure: [number, number, number];
    figureX: number;
    seed: number;
  }
> = {
  welcome: {
    tone: "cobalt",
    skyTop: [10, 44, 126],
    skyLow: [34, 90, 194],
    rim: [176, 108, 66],
    groundTop: [244, 236, 215],
    groundLow: [233, 223, 198],
    ink: [28, 76, 174],
    figure: [13, 34, 88],
    figureX: 0.44,
    seed: 11
  },
  "scheme-paper": {
    tone: "paper",
    skyTop: [36, 76, 138],
    skyLow: [122, 160, 194],
    rim: [194, 174, 144],
    groundTop: [244, 244, 238],
    groundLow: [228, 229, 221],
    ink: [51, 96, 68],
    figure: [28, 42, 34],
    figureX: 0.36,
    seed: 23
  },
  "scheme-night": {
    tone: "night",
    skyTop: [10, 22, 58],
    skyLow: [24, 52, 118],
    rim: [86, 106, 142],
    groundTop: [32, 30, 26],
    groundLow: [20, 18, 16],
    ink: [148, 188, 114],
    figure: [198, 212, 184],
    figureX: 0.36,
    seed: 29
  },
  "scheme-saffron": {
    tone: "saffron",
    skyTop: [22, 56, 132],
    skyLow: [216, 134, 72],
    rim: [238, 188, 118],
    groundTop: [245, 231, 194],
    groundLow: [228, 206, 158],
    ink: [152, 74, 34],
    figure: [64, 30, 16],
    figureX: 0.36,
    seed: 37
  }
};

type HorizonPlateProps = {
  chapter: HorizonChapter;
  alt: string;
  active?: boolean;
  paused?: boolean;
  pulseTick?: number;
  onRoomChange?: (hasRoom: boolean) => void;
  className?: string;
};

/**
 * Generates Step 1 (untouched first horizon) and Step 2 (same horizon across Paper,
 * Night, and Saffron light) with diagonal Bayer ink-press reveal on entry or scheme switch,
 * reactive pen-name ripple on Step 1, and whisper-slow ambient atmosphere.
 */
export function HorizonTrilogyPlate({
  chapter,
  alt,
  active = true,
  paused = false,
  pulseTick = 0,
  onRoomChange,
  className = ""
}: HorizonPlateProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hasRoom, setHasRoom] = useState(true);
  const palette = HORIZON_PALETTES[chapter];
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hidden = usePageHidden();

  const pulseStartRef = useRef<number | null>(null);
  const prevPulseTickRef = useRef(pulseTick);
  const pausedRef = useRef(paused);
  const activeRef = useRef(active);
  const hiddenRef = useRef(hidden);
  const reducedRef = useRef(reducedMotion);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const revealStartRef = useRef<number>(performance.now());
  const prevActiveRef = useRef(active);

  pausedRef.current = paused;
  activeRef.current = active;
  hiddenRef.current = hidden;
  reducedRef.current = reducedMotion;

  useEffect(() => {
    if (active && !prevActiveRef.current) {
      revealStartRef.current = performance.now();
    }
    prevActiveRef.current = active;
    wakeLoopRef.current?.();
  }, [active, paused, hidden, reducedMotion]);

  useEffect(() => {
    if (pulseTick !== prevPulseTickRef.current) {
      prevPulseTickRef.current = pulseTick;
      pulseStartRef.current = performance.now();
      wakeLoopRef.current?.();
    }
  }, [pulseTick]);

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let rafId = 0;

    let cachedCols = 0;
    let cachedRows = 0;
    let cachedWidth = 0;
    let cachedHeight = 0;
    let cachedCell = 4;
    let cachedDpr = 1;
    let pixels: Uint8ClampedArray | null = null;

    revealStartRef.current = performance.now();
    const animOrigin = performance.now();
    let lastDraw = 0;

    function measure(): boolean {
      const host = hostRef.current;
      const canvas = canvasRef.current;
      if (!host || !canvas) return false;

      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width < 16 || height < 68) {
        if (!cancelled) {
          setHasRoom(false);
          if (activeRef.current) onRoomChange?.(false);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        pixels = null;
        return false;
      }

      if (!cancelled) {
        setHasRoom(true);
        if (activeRef.current) onRoomChange?.(true);
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      const cell = width < 420 ? 3.5 : 4.0;
      const cols = Math.max(24, Math.ceil(width / cell));
      const rows = Math.max(24, Math.ceil(height / cell));

      if (!pixels || cols !== cachedCols || rows !== cachedRows) {
        pixels = new Uint8ClampedArray(cols * rows * 4);
      }
      cachedCols = cols;
      cachedRows = rows;
      cachedWidth = width;
      cachedHeight = height;
      cachedCell = cell;
      cachedDpr = dpr;
      return true;
    }

    function drawFrame(now: number) {
      const canvas = canvasRef.current;
      if (!canvas || !pixels) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const reduced = reducedRef.current || pausedRef.current;
      const t = reduced ? 0 : (now - animOrigin) / 1000;
      const reveal = reduced ? 1 : easeOutCubic((now - revealStartRef.current) / REVEAL_MS);

      const pulseAge =
        pulseStartRef.current !== null && !reduced
          ? Math.min(1, (now - pulseStartRef.current) / 1700)
          : 1;
      const pulseActive = pulseAge < 1;
      const pulseEnvelope = pulseActive ? Math.sin(pulseAge * Math.PI) : 0;

      const cols = cachedCols;
      const rows = cachedRows;
      const aspect = cols / rows;
      const { skyTop, skyLow, rim, groundTop, groundLow, ink, figure, figureX, seed } = palette;

      const horizonAt = (nx: number) => 0.335 + 0.038 * Math.pow((nx - 0.5) * 2, 2);
      const figHorizonY = horizonAt(figureX);

      const birdDrift = (t * 0.0045) % 0.14;
      const birdFlap = Math.sin(t * 2.1) * 0.0018;

      for (let row = 0; row < rows; row++) {
        const ny = (row + 0.5) / rows;
        for (let col = 0; col < cols; col++) {
          const nx = (col + 0.5) / cols;
          const hY = horizonAt(nx);
          const grain = (hash2d(col, row, seed) - 0.5) * 26;
          const fineGrain = (hash2d(col * 2 + 1, row * 2 + 3, seed + 5) - 0.5) * 14;

          let rgb: [number, number, number];

          if (ny < hY) {
            const skyT = Math.pow(ny / hY, 1.35);
            rgb = lerpRgb(skyTop, skyLow, skyT);

            const wave = Math.sin(nx * 5.2 + ny * 6.5 - t * 0.22) * Math.cos(nx * 2.8 - ny * 4.0 + t * 0.14);

            if (chapter === "scheme-saffron") {
              const sunBreath = 1 + Math.sin(t * 0.7) * 0.08;
              const horizonGlow = Math.exp(-Math.pow((hY - ny) / (0.14 * sunBreath), 2));
              rgb = lerpRgb(rgb, rim, horizonGlow * 0.58);
              const sunDist = Math.hypot((nx - 0.72) * aspect, ny - (hY - 0.055));
              if (sunDist < 0.072 * sunBreath) {
                const sunAmt = Math.pow(1 - sunDist / (0.072 * sunBreath), 1.6);
                rgb = lerpRgb(rgb, [252, 236, 188], sunAmt * 0.85);
              }
            } else if (chapter === "scheme-night") {
              const moonDist = Math.hypot((nx - 0.72) * aspect, ny - 0.145);
              const cutDist = Math.hypot((nx - 0.703) * aspect, ny - 0.138);
              if (moonDist < 0.044 && cutDist > 0.036) {
                rgb = lerpRgb(rgb, [238, 236, 220], 0.9);
              } else if (hash2d(col, row, 91) > 0.991 && ny < hY - 0.05) {
                const starPhase = hash2d(col, row, 137) * Math.PI * 2;
                const twinkle = 0.36 + 0.64 * (0.5 + 0.5 * Math.sin(t * 1.15 + starPhase));
                rgb = lerpRgb(rgb, [228, 236, 248], twinkle * 0.84);
              }
            } else if (chapter === "scheme-paper") {
              const cloud = Math.max(0, Math.sin((nx - t * 0.018) * 7 + 0.5) * Math.sin(ny * 13) + 0.25);
              rgb = lerpRgb(rgb, [232, 236, 234], cloud * 0.22);
            }

            const distToHorizon = hY - ny;
            if (distToHorizon < 0.032) {
              const rimT = Math.pow(1 - distToHorizon / 0.032, 1.9);
              rgb = lerpRgb(rgb, rim, rimT * (chapter === "scheme-night" ? 0.45 : 0.72));
            }

            rgb = [
              rgb[0] + grain * 0.75 + wave * 6,
              rgb[1] + grain * 0.75 + wave * 6,
              rgb[2] + grain * 0.85 + wave * 8
            ];
          } else {
            const gT = (ny - hY) / (1 - hY);
            rgb = lerpRgb(groundTop, groundLow, gT);

            const belowHorizon = ny - hY;
            if (belowHorizon < 0.012) {
              const edgeT = 1 - belowHorizon / 0.012;
              rgb = lerpRgb(rgb, rim, edgeT * 0.25);
            }

            if (chapter === "welcome") {
              const rx = (nx - figureX) * aspect;
              const ry = (ny - (figHorizonY + 0.17)) * 2.05;
              const dist = Math.hypot(rx, ry);
              const breath = Math.sin(t * 0.65) * 0.016;
              const singleRing = Math.exp(-Math.pow((dist - (0.17 + breath)) / 0.022, 2));
              const outerWhisper = Math.exp(-Math.pow((dist - (0.29 + breath * 1.3)) / 0.024, 2)) * 0.55;
              const innerHalo = Math.exp(-Math.pow((dist - (0.075 + breath * 0.7)) / 0.018, 2)) * 0.45;
              const penPulse = pulseActive
                ? Math.exp(-Math.pow((dist - (0.05 + pulseAge * 0.48)) / 0.026, 2)) * pulseEnvelope * 0.85
                : 0;
              const stippleMask = hash2d(col, row, 107) > 0.34 ? 1 : 0.22;
              const ringInk = Math.min(1, (singleRing * 0.65 + outerWhisper + innerHalo + penPulse) * stippleMask);
              rgb = lerpRgb(rgb, ink, ringInk * 0.72);
            } else {
              const perspectiveY = Math.pow(Math.max(0.01, gT), 0.72);
              const flowSpeed = chapter === "scheme-night" ? 0.32 : 0.45;
              const wavePhase =
                perspectiveY * 18.5 -
                t * flowSpeed +
                Math.sin(nx * 4.2 + t * 0.16 + (chapter === "scheme-saffron" ? 1.1 : 0.4)) * 1.15;
              const band = Math.pow(Math.max(0, Math.sin(wavePhase)), 2.2);
              const depthFade = Math.min(1, gT * 3.2) * (1 - gT * 0.22);
              const lightCenter = 0.58 - gT * 0.22 + Math.sin(t * 0.28) * 0.035;
              const lightSweep = Math.exp(-Math.pow((nx - lightCenter) / 0.34, 2));
              const stipple = hash2d(col, row, seed + 41) > 0.28 ? 1 : 0.25;
              const inkStrength = band * depthFade * (0.48 + lightSweep * 0.42) * stipple;
              rgb = lerpRgb(rgb, ink, inkStrength * (chapter === "scheme-night" ? 0.52 : 0.56));
            }

            const shDx = nx - figureX;
            const shDy = ny - figHorizonY;
            if (shDy >= 0 && shDy < 0.055) {
              const expectedDx = -shDy * 1.45;
              if (Math.abs(shDx - expectedDx) < 0.016 * (1 - shDy / 0.07)) {
                rgb = lerpRgb(rgb, figure, 0.58 * (1 - shDy / 0.06));
              }
            }

            rgb = [
              rgb[0] + grain * 0.55 + fineGrain,
              rgb[1] + grain * 0.55 + fineGrain,
              rgb[2] + grain * 0.55 + fineGrain
            ];
          }

          const fDx = Math.abs(nx - figureX) * aspect;
          const fTop = figHorizonY - 0.048;
          const fBot = figHorizonY + 0.004;
          if (ny >= fTop && ny <= fBot) {
            const relY = (ny - fTop) / (fBot - fTop);
            const halfW = relY < 0.24 ? 0.0065 : relY < 0.72 ? 0.0095 : 0.0068;
            if (fDx <= halfW) {
              rgb = figure;
            }
          }

          if (chapter === "welcome" || chapter === "scheme-paper" || chapter === "scheme-saffron") {
            const b1x = Math.abs(nx - (0.62 + birdDrift)) * aspect;
            const b2x = Math.abs(nx - (0.665 + birdDrift)) * aspect;
            const b1 = b1x < 0.011 && Math.abs(ny - (0.19 + b1x * 0.55 + birdFlap)) < 0.0045;
            const b2 = b2x < 0.009 && Math.abs(ny - (0.215 + b2x * 0.55 - birdFlap * 0.8)) < 0.004;
            if (b1 || b2) {
              rgb = figure;
            }
          }

          const out = (row * cols + col) * 4;
          pixels[out] = clampByte(rgb[0]);
          pixels[out + 1] = clampByte(rgb[1]);
          pixels[out + 2] = clampByte(rgb[2]);
          pixels[out + 3] = 255;
        }
      }

      ctx.setTransform(cachedDpr, 0, 0, cachedDpr, 0, 0);
      renderBayerMatrix(ctx, pixels, cols, rows, cachedWidth, cachedHeight, cachedCell, palette.tone, reveal);
    }

    function tick(now: number) {
      if (cancelled) return;
      rafId = 0;
      const isActive = activeRef.current;
      const isPaused = pausedRef.current;
      const isHidden = hiddenRef.current;
      const isReduced = reducedRef.current;
      const shouldLoop = isActive && !isPaused && !isHidden && !isReduced;
      if (!isActive || isHidden) return;

      if (now - lastDraw >= FRAME_INTERVAL_MS || lastDraw === 0) {
        lastDraw = now;
        drawFrame(now);
      }

      if (shouldLoop) {
        rafId = requestAnimationFrame(tick);
      }
    }

    const wakeLoop = () => {
      if (cancelled || !pixels) return;
      lastDraw = 0;
      if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    };
    wakeLoopRef.current = wakeLoop;

    const host = hostRef.current;
    if (host) {
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(rafId);
        rafId = 0;
        if (measure()) {
          wakeLoop();
        }
      });
      observer.observe(host);
    }

    return () => {
      cancelled = true;
      wakeLoopRef.current = null;
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [chapter, palette]);

  return (
    <div
      ref={hostRef}
      style={{ backgroundColor: hasRoom ? SUBSTRATE_BY_TONE[palette.tone] : "transparent" }}
      className={`h-full w-full overflow-hidden transition-opacity duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        active && hasRoom ? "opacity-100" : "opacity-0"
      } ${className}`}
    >
      <canvas
        ref={canvasRef}
        role={active ? "img" : undefined}
        aria-label={active ? alt : undefined}
        aria-hidden={!active}
        className="block h-full w-full"
      />
    </div>
  );
}
