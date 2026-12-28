export const DARK_MARK = "#1c1a17";
export const LIGHT_MARK = "#fcfcfa";

export type RoughSheetPalette = { background: string; mark: string };

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722;
}

const crossover = Math.sqrt((luminance(DARK_MARK) + 0.05) * (luminance(LIGHT_MARK) + 0.05)) - 0.05;

export function markForBackground(background: string): string {
  return /^#[0-9a-f]{6}$/i.test(background) && luminance(background) < crossover ? LIGHT_MARK : DARK_MARK;
}
