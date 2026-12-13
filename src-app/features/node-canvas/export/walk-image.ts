/** The export walker's pictures: where `object-fit` puts one, and its pixels as a data URL */
import { pictureUrl } from '@utils/graphics/picture-url';
import type { SceneRect } from './scene';

interface Size {
  width: number;
  height: number;
}

/** Where a picture of `size` is drawn in its content box (`object-fit`, `object-position`) */
export function fitImage(box: SceneRect, size: Size, fit: string, position: string): SceneRect {
  const contain = Math.min(box.width / size.width, box.height / size.height);
  const cover = Math.max(box.width / size.width, box.height / size.height);
  const scale: Record<string, number> = {
    contain,
    cover,
    none: 1,
    'scale-down': Math.min(1, contain),
  };
  const s = scale[fit];
  const width = s === undefined ? box.width : size.width * s;
  const height = s === undefined ? box.height : size.height * s;
  const [x = '50%', y = '50%'] = (position || '50% 50%').split(' ');
  const place = (value: string, room: number) =>
    value.endsWith('%') ? (parseFloat(value) / 100) * room : parseFloat(value) || 0;
  return {
    x: box.x + place(x, box.width - width),
    y: box.y + place(y, box.height - height),
    width,
    height,
  };
}

/** Formats every SVG viewer reads: such a picture's own file goes into the export */
const PORTABLE = /^data:image\/(?:png|jpeg|gif)[;,]/i;

/**
 * A picture as a data URL: its own file when it's embedded already, else its own pixels, not the
 * screen's. `null` when the browser doesn't give them (a picture of another origin).
 */
export function imageSource(img: HTMLImageElement): string | null {
  if (PORTABLE.test(img.src)) return img.src;
  return pictureUrl(img, { width: img.naturalWidth, height: img.naturalHeight });
}
