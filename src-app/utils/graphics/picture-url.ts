/** A drawable picture's pixels as a data URL: its own for a bitmap, as many as it needs for an SVG */

interface Size {
  width: number;
  height: number;
}

type PictureType = 'image/png' | 'image/jpeg';

/** A JPEG's quality, written again from its pixels */
const JPEG_QUALITY = 0.95;

/** An SVG's pixels to each px it's drawn at: sharp in a PNG of 4× */
const SVG_DENSITY = 4;
/** The most pixels on a side of an SVG's picture */
const SVG_MAX_SIDE = 4096;
/** The size an `<img>` takes for an SVG that gives none */
const SVG_DEFAULT = { width: 300, height: 150 };

function drawnUrl(
  { width, height }: Size,
  draw: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => void,
  type: PictureType = 'image/png'
): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    draw(ctx, canvas);
    return canvas.toDataURL(type, JPEG_QUALITY);
  } catch {
    return null;
  }
}

/** A picture's pixels at `size`; `null` when the browser doesn't give them */
export function pictureUrl(
  picture: CanvasImageSource,
  size: Size,
  type?: PictureType
): string | null {
  return drawnUrl(
    size,
    (ctx, { width, height }) => ctx.drawImage(picture, 0, 0, width, height),
    type
  );
}

/**
 * Whether an SVG may have no width or height of its own. A canvas draws such a one as large as
 * the canvas itself is, so it comes out right only on one of the picture's natural size
 */
const maybeUnsized = (picture: CanvasImageSource): picture is HTMLImageElement =>
  picture instanceof HTMLImageElement &&
  (picture.naturalWidth === SVG_DEFAULT.width || picture.naturalHeight === SVG_DEFAULT.height);

/** A picture on a canvas of its natural size */
function atNaturalSize(picture: HTMLImageElement): CanvasImageSource {
  const canvas = document.createElement('canvas');
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  canvas.getContext('2d')?.drawImage(picture, 0, 0);
  return canvas;
}

/** Whether a picture is an SVG, which has no pixels of its own (loaded from a `data:` URL) */
export function isSvgPicture(picture: CanvasImageSource): boolean {
  return picture instanceof HTMLImageElement && /^data:image\/svg\+xml[;,]/i.test(picture.src);
}

/**
 * An SVG's picture as it's drawn at `size`, or only a `part` of that, sharp in an enlarged export.
 * Its own size may be a small one, or none.
 */
export function svgPictureUrl(
  picture: CanvasImageSource,
  size: Size,
  part: Size & { x: number; y: number } = { ...size, x: 0, y: 0 }
): string | null {
  const density = Math.min(SVG_DENSITY, SVG_MAX_SIDE / Math.max(part.width, part.height));
  return drawnUrl(
    { width: part.width * density, height: part.height * density },
    (ctx, { width, height }) => {
      const [sx, sy] = [width / part.width, height / part.height];
      const source = maybeUnsized(picture) ? atNaturalSize(picture) : picture;
      ctx.drawImage(source, -part.x * sx, -part.y * sy, size.width * sx, size.height * sy);
    }
  );
}
