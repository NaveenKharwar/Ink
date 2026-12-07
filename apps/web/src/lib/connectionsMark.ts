// The mark for Echoes: three accent ink-drop dots joined by hairline threads.
// Still at rest so it never competes with writing; on pointer hover, the three corners
// orbit in 3D perspective; when pressed or open, it settles into a tilted accent badge.
// Coordinates are on a 24-point grid.

export type MarkState = "rest" | "hover" | "press" | "active";
export type Point = [number, number];
export type Corner = { p: Point; r: number; o: number };

export const BASE_CORNERS: readonly [Corner, Corner, Corner] = [
  { p: [12.2, 4.8], r: 2.15, o: 1 },
  { p: [4.8, 17.8], r: 1.95, o: 1 },
  { p: [19.2, 18.4], r: 1.8, o: 1 }
];

const CENTER: Point = [12, 13.6];
const PHASES: readonly [number, number, number] = [0, 2.1, 4.2];

/** Duration of one full 3D orbit cycle on hover, in milliseconds. */
export const ORBIT_PERIOD_MS = 2400;

/** Joined (press, active) means the mark is settled into its tilted open state. */
export const isJoined = (state: MarkState): state is "press" | "active" => state === "press" || state === "active";

/**
 * Projects the three corners into 3D perspective `ms` milliseconds into hover.
 * Depth `z` drives perspective scale, dot radius, and luminance; ramps in over 240ms.
 */
export function project3D(ms: number): [Corner, Corner, Corner] {
  if (ms <= 0) return [BASE_CORNERS[0], BASE_CORNERS[1], BASE_CORNERS[2]];
  const easeIn = Math.min(1, ms / 240);
  const turn = (ms / ORBIT_PERIOD_MS) * Math.PI * 2;
  return BASE_CORNERS.map((corner, i) => {
    const phase = PHASES[i]!;
    const yaw = turn + phase;
    const z = Math.sin(yaw) * easeIn;
    const scale = 1 + z * 0.14;
    const dx = Math.cos(yaw) * 0.55 * easeIn;
    const dy = Math.sin(yaw * 1.2 + phase) * 0.45 * easeIn;
    return {
      p: [CENTER[0] + (corner.p[0] - CENTER[0]) * scale + dx, CENTER[1] + (corner.p[1] - CENTER[1]) * scale + dy],
      r: corner.r * (1 + z * 0.22),
      o: 0.7 + 0.3 * ((z + 1) / 2)
    };
  }) as [Corner, Corner, Corner];
}
