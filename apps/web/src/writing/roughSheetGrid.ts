const BASE_STEP = 28;

export type GridTransform = { x: number; y: number; scale: number };
export type PreviewTransform = GridTransform & { width: number; height: number };

export function roughGrid({ x, y, scale }: GridTransform) {
  const base = BASE_STEP * scale;
  // Every level is a subset of the original scene lattice.
  const multiple = 2 ** Math.max(0, Math.ceil(Math.log2(12 / base)));
  const step = base * multiple;
  const radius = Math.max(1.1, Math.min(2.2, 1.35 * Math.sqrt(scale)));
  // CSS radial gradients center their dot within each repeated tile.
  const phase = (value: number) => ((value - step / 2) % step + step) % step;
  return {
    step, radius, x: phase(x), y: phase(y),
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
  const { x, y, step, radius } = roughGrid(transform);
  element.style.backgroundSize = `${step}px ${step}px`;
  element.style.backgroundPosition = `${x}px ${y}px`;
  element.style.setProperty("--rough-grid-radius", `${radius}px`);
}

export function roughGridColor(background: string, dark: boolean) {
  const value = background.replace("#", "");
  const luminance = (parseInt(value.slice(0, 2), 16) * 299 +
    parseInt(value.slice(2, 4), 16) * 587 + parseInt(value.slice(4, 6), 16) * 114) / 1000;
  const visuallyDark = dark ? luminance >= 128 : luminance < 128;
  return visuallyDark ? "rgba(237, 237, 236, 0.28)" : "rgba(23, 24, 26, 0.24)";
}
