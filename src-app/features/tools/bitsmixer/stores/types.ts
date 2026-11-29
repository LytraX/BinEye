export * from '@shared/tools/bitsmixer/projection/sheet';

/**
 * The Hex view's sizes, from its rows' layout (`hexLayout`, `hexWidth`) at the
 * widest character of its font (`HEX_CHAR_WIDTH`.23 px), offsets of up to 10 digits (1 TiB),
 * plus the scrollbar (10) and the frame (2); `hex-fit.test.ts` holds them to it:
 * - the least: 8 bytes a row and their text.4 + 12, so 358;
 * - the default: 16 bytes a row and their text.9 + 12, so 600 (560 before: 16 didn't fit)
 */
export const HEX_MONITOR_DEFAULT_SIZE = { width: 600, height: 320 };
export const HEX_MONITOR_MIN_SIZE = { width: 358, height: 160 };
export const TEXT_MONITOR_DEFAULT_SIZE = { width: 560, height: 320 };
export const TEXT_MONITOR_MIN_SIZE = { width: 320, height: 160 };
export const TREE_MONITOR_DEFAULT_SIZE = { width: 460, height: 360 };
export const TREE_MONITOR_MIN_SIZE = { width: 340, height: 200 };
export const ENTROPY_MONITOR_DEFAULT_SIZE = { width: 560, height: 260 };
export const ENTROPY_MONITOR_MIN_SIZE = { width: 360, height: 180 };
export const CHECK_MONITOR_DEFAULT_SIZE = { width: 560, height: 380 };
// 200: the outputs are a strip (68 px); one input, the bar and a row still show
export const CHECK_MONITOR_MIN_SIZE = { width: 400, height: 200 };
/**
 * The Input node: its width, and its field's greatest height. 600 px holds a row of
 * 16 bytes; under it a row holds 8. The field's height is a maximum: a short value takes less
 */
export const INPUT_DEFAULT_SIZE = { width: 600, height: 240 };
export const INPUT_MIN_SIZE = { width: 360, height: 60 };
