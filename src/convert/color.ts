import type { EsriColor } from '../arcgis/types.ts';

/** Converts an ArcGIS `[r, g, b, a]` color (0..255) into a CSS color, or null when missing/invisible. */
export function esriColorToCss(color: EsriColor | null | undefined): string | null {
  if (!Array.isArray(color) || color.length < 3) return null;
  const [r, g, b, a = 255] = color;
  if (a <= 0) return null;
  if (a >= 255)
    return `#${[r, g, b].map((channel) => clampChannel(channel).toString(16).padStart(2, '0')).join('')}`;
  return `rgba(${clampChannel(r)}, ${clampChannel(g)}, ${clampChannel(b)}, ${Math.round((a / 255) * 1000) / 1000})`;
}

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** Parses `#rgb`/`#rrggbb` into channels. */
export function parseHexColor(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1];
  return [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** Picks black or white text for a background color (WCAG relative luminance). */
export function readableForeground(background: string): string {
  const rgb = parseHexColor(background);
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.4 ? '#111827' : '#ffffff';
}

/** ArcGIS symbol sizes are in points; MapLibre uses CSS pixels. */
export function pointsToPixels(points: number | undefined, fallback = 0): number {
  if (points === undefined || !Number.isFinite(points)) return fallback;
  return Math.round(points * (4 / 3) * 100) / 100;
}
