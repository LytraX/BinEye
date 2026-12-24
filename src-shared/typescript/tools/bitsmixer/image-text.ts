/** What an image value is, in words: "8,160 × 6,120 · RGBA 8" */
import i18n from 'i18next';
import type { ImageInfo } from './image-value';

/**
 * An image's size and pixel format. What it left out of its bytes is said after them (`after`), or
 * in the format's place, where that is already in sight (`instead`)
 */
export function imageText(
  {
    width,
    height,
    format,
    leftOut = 0,
  }: Pick<ImageInfo, 'width' | 'height' | 'format'> & {
    leftOut?: number;
  },
  left?: 'after' | 'instead'
): string {
  const number = (n: number) => n.toLocaleString(i18n.language);
  const said = [`${number(width)} × ${number(height)}`];
  const leftOver = left !== undefined && leftOut > 0;
  if (!leftOver || left === 'after') said.push(i18n.t(`tools.bitsmixer.image.formats.${format}`));
  if (leftOver)
    said.push(
      i18n.t('tools.bitsmixer.image.leftOut', { count: leftOut, formatted: number(leftOut) })
    );
  return said.join(' · ');
}
