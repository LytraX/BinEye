/**
 * SVG → PNG through the webview's canvas. The SVG is loaded from a `data:` URL: a `blob:` URL
 * taints the canvas when the SVG holds a `foreignObject` (Chrome, Edge/WebView2). See
 * docs/en/architecture/sheets/calculator/EXPORT.md#4-rasterise-png.
 */

/** Largest PNG side, px */
export const MAX_PNG_SIDE = 16384;
/** Largest PNG area, px (100 MP) */
export const MAX_PNG_PIXELS = 100_000_000;

/**
 * The scale a `width` × `height` image is rasterised at: `scale` when the PNG fits the limits,
 * otherwise the largest scale that fits, rounded down to 2 decimals
 */
export function fitPngScale(width: number, height: number, scale: number): number {
  const fits = (s: number) =>
    Math.round(width * s) <= MAX_PNG_SIDE &&
    Math.round(height * s) <= MAX_PNG_SIDE &&
    Math.round(width * s) * Math.round(height * s) <= MAX_PNG_PIXELS;

  if (fits(scale)) return scale;

  const largest = Math.min(
    MAX_PNG_SIDE / width,
    MAX_PNG_SIDE / height,
    Math.sqrt(MAX_PNG_PIXELS / (width * height))
  );
  let fitted = Math.floor(largest * 100) / 100;
  // Rounding the pixel size up can still overshoot by one
  while (fitted > 0.01 && !fits(fitted)) {
    fitted = Math.round((fitted - 0.01) * 100) / 100;
  }
  return fitted;
}

/**
 * The scale the reduced-scale message (`pngScaleReduced`) names: the one used, when it's below the
 * one chosen; null when there's nothing to say (an SVG, or a PNG at the chosen scale)
 */
export function reducedPngScale(used: number | null, chosen: number): number | null {
  return used !== null && used < chosen ? used : null;
}

export interface RasterizedPng {
  blob: Blob;
  /** The scale used: the requested one, or less when it didn't fit */
  scale: number;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load the SVG as an image'));
    img.src = src;
  });
}

/**
 * Rasterise an SVG of `width` × `height` px at `scale` (reduced to fit the limits), over
 * `background`: whole px rarely have the SVG's exact proportions, which it keeps, so a strip under
 * a px wide at two of its sides would be see-through
 */
export async function rasterizeSvg(
  svg: string,
  width: number,
  height: number,
  scale: number,
  background: string
): Promise<RasterizedPng> {
  const used = fitPngScale(width, height, scale);
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * used);
  canvas.height = Math.round(height * used);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create a canvas context');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to create the PNG');
  return { blob, scale: used };
}
