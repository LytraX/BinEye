import { JUNCTION_SIZE } from '@features/node-canvas/nodes/junction';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { TEMPLATE_OP } from '@shared/tools/bitsmixer/projection/template';
import type { NewNode } from './sheet-store';
import { chainPortSize } from '../features/nodes/chain-port-layout';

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
/** The Diff monitor opens wider than the others (one column with both line numbers) */
export const DIFF_MONITOR_DEFAULT_SIZE = { width: 840, height: 380 };
export const DIFF_MONITOR_MIN_SIZE = { width: 400, height: 200 };
export const IMAGE_MONITOR_DEFAULT_SIZE = { width: 360, height: 360 };
export const IMAGE_MONITOR_MIN_SIZE = { width: 300, height: 160 };
export const CHECK_MONITOR_DEFAULT_SIZE = { width: 560, height: 380 };
// 200: the outputs are a strip (68 px); one input, the bar and a row still show
export const CHECK_MONITOR_MIN_SIZE = { width: 400, height: 200 };
export const TREE_NODE_DEFAULT_SIZE = { width: 540, height: 300 };
export const TREE_NODE_MIN_SIZE = CHECK_MONITOR_MIN_SIZE;
/**
 * The Input node: its width, and its field's greatest height. 600 px holds a row of
 * 16 bytes; under it a row holds 8. The field's height is a maximum: a short value takes less
 */
export const INPUT_DEFAULT_SIZE = { width: 600, height: 240 };
export const INPUT_MIN_SIZE = { width: 360, height: 60 };
/**
 * The List input: its width, and its field's height (`LIST_LINE` px a line, `LIST_FIELD_PAD` above
 * and below them). Without a height of its own the field grows with its lines (3 to 12); the
 * least is 3 lines
 */
export const LIST_LINE = 18;
export const LIST_FIELD_PAD = 12;
export const LIST_INPUT_MIN_SIZE = {
  width: INPUT_MIN_SIZE.width,
  height: 3 * LIST_LINE + LIST_FIELD_PAD,
};
/**
 * The Template node: its width, and its editor's height (the slot rows above it come on top). The
 * least holds a slot's row with its three chips, and two lines of the template
 */
export const TEMPLATE_DEFAULT_SIZE = { width: 460, height: 140 };
export const TEMPLATE_MIN_SIZE = { width: 340, height: 56 };
/**
 * The Template node's rows besides its editor, before they're measured: the header, a slot's row,
 * the syntax's strip under the editor and the result's line
 */
export const TEMPLATE_ROWS_HEIGHT = 110;

/** A node's size before it is measured */
export function estimatedSize(
  node: BmUiNode | NewNode,
  valuesOpen = false
): { width: number; height: number } {
  switch (node.kind) {
    case 'op':
      return node.op === TEMPLATE_OP
        ? {
            width: ('width' in node && node.width) || TEMPLATE_DEFAULT_SIZE.width,
            height:
              (('height' in node && node.height) || TEMPLATE_DEFAULT_SIZE.height) +
              TEMPLATE_ROWS_HEIGHT,
          }
        : { width: 300, height: 170 };
    case 'chain':
      return { width: 300, height: 170 };
    case 'chainOutput':
      return chainPortSize('', false);
    case 'chainInput':
      return chainPortSize('raw' in node ? node.raw.valueType : 'bytes', valuesOpen);
    case 'file':
      return { width: 300, height: 130 };
    case 'input':
      return { width: 300, height: 150 };
    case 'input.number':
      return { width: 300, height: 110 };
    case 'input.list':
      return { width: 300, height: 220 };
    case 'opaque':
      return { width: 220, height: 80 };
    case 'reroute':
      return { width: JUNCTION_SIZE, height: JUNCTION_SIZE };
    case 'monitor.text':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: TEXT_MONITOR_DEFAULT_SIZE.width, height: TEXT_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.entropy':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: ENTROPY_MONITOR_DEFAULT_SIZE.width,
            height: ENTROPY_MONITOR_DEFAULT_SIZE.height + 24,
          };
    case 'monitor.save':
      return { width: 300, height: 100 };
    case 'monitor.image':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: IMAGE_MONITOR_DEFAULT_SIZE.width,
            height: IMAGE_MONITOR_DEFAULT_SIZE.height + 24,
          };
    case 'monitor.hex':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: HEX_MONITOR_DEFAULT_SIZE.width, height: HEX_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.tree':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: TREE_MONITOR_DEFAULT_SIZE.width, height: TREE_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.report':
    case 'monitor.diff':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: DIFF_MONITOR_DEFAULT_SIZE.width,
            height: DIFF_MONITOR_DEFAULT_SIZE.height + 24,
          };
    case 'monitor.check':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: CHECK_MONITOR_DEFAULT_SIZE.width,
            height: CHECK_MONITOR_DEFAULT_SIZE.height + 24,
          };
    case 'tree':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { ...TREE_NODE_DEFAULT_SIZE, height: TREE_NODE_DEFAULT_SIZE.height + 24 };
  }
}
