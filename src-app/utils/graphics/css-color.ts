/** A colour as SVG tools read it: `#rrggbb` plus an opacity (0–1) */
export interface SvgColor {
  color: string;
  opacity: number;
}

const hex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');

/**
 * A CSS colour as `#rrggbb` plus an opacity: `rgb()`/`rgba()` (what `getComputedStyle` and canvas
 * styles hold), `color(srgb …)` (what a computed `color-mix()` is) or
 * `#rgb`/`#rrggbb`/`#rrggbbaa`; `transparent` is black at opacity 0. `null` for a colour it can't
 * read (named colours other than `transparent`, `none`).
 */
export function parseCssColor(css: string | null | undefined): SvgColor | null {
  if (!css) return null;
  const value = css.trim().toLowerCase();
  if (value === 'transparent') return { color: '#000000', opacity: 0 };

  let r: number;
  let g: number;
  let b: number;
  let a = 1;

  const rgb = /^rgba?\(([^)]+)\)$/.exec(value);
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(value);
  if (rgb) {
    // rgb(1, 2, 3), rgba(1, 2, 3, 0.5), rgb(1 2 3 / 50%)
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    [r, g, b] = parts.slice(0, 3).map(Number);
    if (parts[3] !== undefined) {
      a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : Number(parts[3]);
    }
  } else if (srgb) {
    // color(srgb 0.5 0.25 1 / 0.08): the channels from 0 to 1
    const parts = srgb[1].split(/[\s/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    [r, g, b] = parts.slice(0, 3).map(v => Number(v) * 255);
    if (parts[3] !== undefined) a = Number(parts[3]);
  } else if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
    const h =
      value.length === 4
        ? value
            .slice(1)
            .split('')
            .map(c => c + c)
            .join('')
        : value.slice(1);
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else {
    return null;
  }

  if ([r, g, b, a].some(Number.isNaN)) return null;
  return { color: `#${hex2(r)}${hex2(g)}${hex2(b)}`, opacity: Math.max(0, Math.min(1, a)) };
}
