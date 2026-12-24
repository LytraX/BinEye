import {
  HEX_CHAR_WIDTH,
  hexLayout,
  hexWidth,
  SCROLLBAR_WIDTH,
} from '@shared/tools/bitsmixer/hex-layout';

const WIDTH = 280;
const BODY_PADDING = 32;
export const FIELD_WIDTH = WIDTH - BODY_PADDING;
export const FIELD_HEIGHT = 120;
export const LIST_FIELD_ROWS = 8;
// Four offset digits cover a 64 KiB constant. Leave room for the scrollbar and frame.
export const HEX_FIELD_WIDTH =
  Math.ceil(hexWidth(hexLayout(4, 8), HEX_CHAR_WIDTH)) + SCROLLBAR_WIDTH + 2;

/** The chain port's width and a height estimate until the canvas has measured it. */
export function chainPortSize(type: string, valuesOpen: boolean) {
  const height = 170;
  if (!valuesOpen || type === 'record' || type === 'image') return { width: WIDTH, height };
  const bytes = type === 'bytes' || type === 'text';
  // The list editor uses 18 px lines and 14 px of vertical padding and border.
  const field = type.startsWith('list<') ? LIST_FIELD_ROWS * 18 + 14 : bytes ? FIELD_HEIGHT : 36;
  return {
    width: bytes ? HEX_FIELD_WIDTH + BODY_PADDING : WIDTH,
    height: height + 2 * (field + 28),
  };
}
