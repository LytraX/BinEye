/** The export walker's pictures: where `object-fit` puts one, and its pixels as a data URL */
import { isSvgPicture, pictureUrl, svgPictureUrl } from '@utils/graphics/picture-url';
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

/**
 * A picture drawn at `size` as a data URL: its own pixels, or of an SVG the `part` at that size. Always
 * written again, turned as it's shown: its own file may say where and with what it was taken.
 * `null` when the browser doesn't give them (a picture of another origin).
 */
export function imageSource(img: HTMLImageElement, size: Size, part: SceneRect): string | null {
  if (isSvgPicture(img)) return svgPictureUrl(img, size, part);
  const type = /^data:image\/jpeg[;,]/i.test(img.src) ? 'image/jpeg' : 'image/png';
  return pictureUrl(img, { width: img.naturalWidth, height: img.naturalHeight }, type);
}
