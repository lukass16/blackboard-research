/** WCAG relative luminance and contrast for terminal palette checks. */

const HEX = /^#([0-9a-f]{6})$/i;

export function parseHex(hex: string): [number, number, number] {
  const match = HEX.exec(hex.trim());
  if (!match) throw new Error(`Not a #rrggbb color: ${hex}`);
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function channelLuminance(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: [number, number, number]): number {
  return (
    0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2])
  );
}

/** Contrast ratio between two #rrggbb colors (1–21). */
export function contrastRatio(foreground: string, background: string): number {
  const fg = relativeLuminance(parseHex(foreground));
  const bg = relativeLuminance(parseHex(background));
  const lighter = Math.max(fg, bg);
  const darker = Math.min(fg, bg);
  return (lighter + 0.05) / (darker + 0.05);
}

/** WCAG AA for normal-sized text on a background. */
export function passesWcagAaNormal(foreground: string, background: string, min = 4.5): boolean {
  return contrastRatio(foreground, background) >= min;
}
