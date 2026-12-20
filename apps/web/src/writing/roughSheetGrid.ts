const BASE_STEP = 28;
const MAJOR_INTERVAL = 4;

export type GridTransform = { x: number; y: number; scale: number };
export type PreviewTransform = GridTransform & { width: number; height: number };

export function roughGrid({ x, y, scale }: GridTransform) {
  const base = BASE_STEP * scale;
  // Every level is a subset of the original scene lattice.
  const multiple = 2 ** Math.max(0, Math.ceil(Math.log2(12 / base)));
  const step = base * multiple;
  const majorStep = step * MAJOR_INTERVAL;
  const radius = Math.max(0.85, Math.min(1.4, 1.05 * Math.sqrt(scale)));
  const majorRadius = Math.max(1.2, Math.min(2.0, 1.5 * Math.sqrt(scale)));
  // CSS radial gradients center their dot within each repeated tile.
  const phase = (value: number, tile: number) => ((value - tile / 2) % tile + tile) % tile;
  return {
    step,
    majorStep,
    radius,
    majorRadius,
    x: phase(x, step),
    y: phase(y, step),
    majorX: phase(x, majorStep),
    majorY: phase(y, majorStep),
  };
}

export function fitPreviewGrid(image: PreviewTransform, width: number, height: number): GridTransform {
  const fit = Math.min(width / image.width, height / image.height);
  return {
    x: (width - image.width * fit) / 2 + image.x * fit,
    y: (height - image.height * fit) / 2 + image.y * fit,
    scale: image.scale * fit,
  };
}

export function paintRoughGrid(element: HTMLElement, transform: GridTransform) {
  const { x, y, majorX, majorY, step, majorStep, radius, majorRadius } = roughGrid(transform);
  element.style.backgroundSize = `${majorStep}px ${majorStep}px, ${step}px ${step}px`;
  element.style.backgroundPosition = `${majorX}px ${majorY}px, ${x}px ${y}px`;
  element.style.setProperty("--rough-grid-radius", `${radius}px`);
  element.style.setProperty("--rough-grid-major-radius", `${majorRadius}px`);
}

export function roughGridColor(background: string, dark: boolean) {
  const value = background.replace("#", "");
  const luminance = (parseInt(value.slice(0, 2), 16) * 299 +
    parseInt(value.slice(2, 4), 16) * 587 + parseInt(value.slice(4, 6), 16) * 114) / 1000;
  const visuallyDark = dark ? luminance >= 128 : luminance < 128;
  return visuallyDark
    ? { major: "rgba(237, 237, 236, 0.28)", minor: "rgba(237, 237, 236, 0.10)" }
    : { major: "rgba(23, 24, 26, 0.26)", minor: "rgba(23, 24, 26, 0.09)" };
}

export function roughGridImage(background: string, dark: boolean) {
  const { major, minor } = roughGridColor(background, dark);
  return [
    `radial-gradient(circle, ${major} var(--rough-grid-major-radius, 1.5px), transparent calc(var(--rough-grid-major-radius, 1.5px) + 0.4px))`,
    `radial-gradient(circle, ${minor} var(--rough-grid-radius, 1.05px), transparent calc(var(--rough-grid-radius, 1.05px) + 0.35px))`,
  ].join(", ");
}
