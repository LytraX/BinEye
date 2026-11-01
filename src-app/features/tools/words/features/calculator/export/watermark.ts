/**
 * The BinEye watermark of calculator exports: the horizontal logo at the bottom-left, drawn
 * outside the graph in a band the export grows its canvas by, white on a dark background and ink
 * on a light one. It is always on: there is no setting and no way for a user to leave it out -
 * the only way is the internal `watermark: false` of `renderSvg`, which exists for the golden
 * SVG tests alone. The paths are generated (`watermark-logo.ts`), so the export needs no font
 * and fetches nothing.
 */
import { EXPORT_MARGIN } from './scene';
import type { ExportScene, SceneRect } from './scene';
import { WATERMARK_LOGO } from './watermark-logo';

/** The logo's width as a share of the export's width (the user's design of 2026-11-01) */
const WIDTH_RATIO = 0.12;
/**
 * Smallest logo width, CSS px of the SVG: below it the name stops reading (its cap height would
 * fall under 9 px), and it still fits a one-node export with room at the right.
 */
const MIN_WIDTH = 64;
/**
 * Largest logo width, CSS px: exports over 2000 px wide would grow it past a quiet corner mark;
 * a name cap of ~33 px at 20 % opacity is as big as it goes.
 */
const MAX_WIDTH = 240;
/** Below this logo width the line `bineye.lytrax.io` is dropped: its x-height falls under 4 px */
const LINE_MIN_WIDTH = 125;
/** The watermark's opacity */
const OPACITY = 0.2;

/** A number rounded to `digits` decimals, without `-0` */
function f(n: number, digits: number): string {
  const v = Number(n.toFixed(digits));
  return Object.is(v, -0) ? '0' : String(v);
}

/**
 * The WCAG relative luminance of a `#rrggbb` colour (0 black, 1 white); 0 for one it can't read.
 * The opacity of the background paint is ignored: an export's background is always opaque.
 */
function luminance(color: string): number {
  const channel = (i: number) => {
    const part = color.slice(1 + i * 2, 3 + i * 2);
    if (!/^[0-9a-fA-F]{2}$/.test(part)) return NaN;
    const v = parseInt(part, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [channel(0), channel(1), channel(2)];
  if (Number.isNaN(r + g + b)) return 0;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** `-dark` on a dark background, `-light` on a light one */
export function watermarkVariant(scene: ExportScene): 'dark' | 'light' {
  return luminance(scene.background.color) >= 0.5 ? 'light' : 'dark';
}

/** Where the watermark sits and how big it is, world px */
export interface WatermarkPlacement {
  /** The logo box's top-left corner: its left edge on the content's left margin */
  x: number;
  /** Below the scene's bounds, so the graph is never covered */
  y: number;
  /** 12 % of the export's width, clamped to [MIN_WIDTH, MAX_WIDTH] */
  width: number;
  /** `width` at the logo's aspect */
  height: number;
  variant: 'dark' | 'light';
  /** The line `bineye.lytrax.io`: dropped below `LINE_MIN_WIDTH` */
  withLine: boolean;
}

/** The watermark's placement on an export of `scene` */
export function watermarkPlacement(scene: ExportScene): WatermarkPlacement {
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, WIDTH_RATIO * scene.bounds.width));
  return {
    x: scene.bounds.x + EXPORT_MARGIN,
    y: scene.bounds.y + scene.bounds.height,
    width,
    height: (WATERMARK_LOGO.height / WATERMARK_LOGO.width) * width,
    variant: watermarkVariant(scene),
    withLine: width >= LINE_MIN_WIDTH,
  };
}

/**
 * The canvas an export is drawn on: the scene's bounds grown by the watermark's band below them
 * (a top and a bottom margin keep it off the graph), and the scene's bounds itself without it
 */
export function exportBounds(scene: ExportScene, watermark = true): SceneRect {
  if (!watermark) return scene.bounds;
  const { height } = watermarkPlacement(scene);
  return { ...scene.bounds, height: scene.bounds.height + height + EXPORT_MARGIN };
}

/** The watermark's markup: the logo's paths at the placement, as the last thing an export draws */
export function watermarkMarkup(placement: WatermarkPlacement): string {
  const colors = WATERMARK_LOGO.variants[placement.variant];
  const scale = placement.width / WATERMARK_LOGO.width;
  const line = placement.withLine ? `<path fill="${colors.line}" d="${WATERMARK_LOGO.line}"/>` : '';
  return (
    `<g data-export="watermark" opacity="${OPACITY}"` +
    ` transform="translate(${f(placement.x, 2)} ${f(placement.y, 2)}) scale(${f(scale, 6)})">` +
    `<defs>${WATERMARK_LOGO.defs}</defs>` +
    `<g transform="translate(${WATERMARK_LOGO.markTranslate})">${WATERMARK_LOGO.mark}</g>` +
    `<path fill="${colors.name}" d="${WATERMARK_LOGO.name}"/>` +
    `${line}</g>`
  );
}
