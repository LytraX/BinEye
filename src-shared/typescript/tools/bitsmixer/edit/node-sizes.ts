import i18n from 'i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import { JUNCTION_SIZE } from '@shared/format/common/junction';
import type { InlineDataDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import {
  FIELD_BAR_HEIGHT,
  FIELD_LEAST,
  hexFieldLayout,
  textHeightIn,
} from '@shared/tools/bitsmixer/input-field-layout';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { unreadSourceLine } from '@shared/tools/bitsmixer/links/unread-source';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { TEMPLATE_OP, templateRules } from '@shared/tools/bitsmixer/projection/template';
import { requestNames, showsOutput } from '@shared/tools/bitsmixer/projection/request';
import { formatSize } from '@shared/utils/format-size';
import type { Wired } from '@shared/tools/bitsmixer/param-rows';
import { textWidth, wrappedLines } from '@shared/utils/text-width';
import type { NewNode } from './new-node';
import { chainPortSize } from './chain-port-layout';
import {
  chainRows,
  NODE_HEADER,
  OP_NODE_MIN_WIDTH,
  opRowsOf,
  ROW,
  STRIP,
  type NodeRows,
} from './node-rows';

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
/** A Request with nothing wired into it, its address on one line; each `{{name}}` has a row */
export const REQUEST_WIDTH = 380;
const REQUEST_HEIGHT = 341;
export const REQUEST_ROW = 26;
/** Under Send, when it is sent: there once another Request is in front of it */
const REQUEST_AFTER = 26;
const REQUEST_OUTPUT = 24;
export const VARIABLES_WIDTH = 340;
/** A variable's row, and the environment's */
export const VARIABLES_ROW = 30;
const VARIABLES_PAD = 12;
/** The environment's row is there once there is something to choose, or this node has its own */
export const hasEnvironmentRow = (node: Extract<BmUiNode, { kind: 'variables' }>): boolean =>
  node.environment !== undefined || (node.definition?.environments.length ?? 0) > 1;
/**
 * The Input node: its width, and its field's greatest height. 600 px holds a row of
 * 16 bytes; under it a row holds 8. The field's height is a maximum: a short value takes less,
 * unless the node's height is exact. The least is one row, so a drag of a one-line field starts
 * where it is
 */
export const INPUT_DEFAULT_SIZE = { width: 600, height: 240 };
export const INPUT_MIN_SIZE = { width: 360, height: FIELD_LEAST };
/** The least a `height` that is only a limit counts for, whatever the document says */
export const INPUT_LEAST_LIMIT = 60;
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
/** The List input's rows over its field: the padding, the items' type and the field's own line */
const LIST_TYPE_ROW = 45;
/**
 * The Template node: its width, and its editor's height (the slot rows above it come on top). The
 * least holds a slot's row with its three chips, and two lines of the template
 */
export const TEMPLATE_DEFAULT_SIZE = { width: 460, height: 140 };
export const TEMPLATE_MIN_SIZE = { width: 340, height: 56 };
/**
 * The Template node's parts besides its editor and its slots' rows: the header, the syntax's strip
 * under the editor and the result's line
 */
const TEMPLATE_PARTS_HEIGHT = 95;

const LEAST_SIZES: Partial<Record<BmUiNode['kind'], { width: number; height: number }>> = {
  'monitor.hex': HEX_MONITOR_MIN_SIZE,
  'monitor.text': TEXT_MONITOR_MIN_SIZE,
  'monitor.tree': TREE_MONITOR_MIN_SIZE,
  'monitor.check': CHECK_MONITOR_MIN_SIZE,
  'monitor.entropy': ENTROPY_MONITOR_MIN_SIZE,
  'monitor.diff': DIFF_MONITOR_MIN_SIZE,
  'monitor.report': DIFF_MONITOR_MIN_SIZE,
  'monitor.image': IMAGE_MONITOR_MIN_SIZE,
  tree: TREE_NODE_MIN_SIZE,
  input: INPUT_MIN_SIZE,
  'input.list': LIST_INPUT_MIN_SIZE,
};

/** The least a node may be resized to; null for one that has no size of its own */
export function leastSizeOf(node: BmUiNode): { width: number; height: number } | null {
  if (node.kind === 'op') return node.op === TEMPLATE_OP ? TEMPLATE_MIN_SIZE : null;
  return LEAST_SIZES[node.kind] ?? null;
}

/** Whether the node is an Input whose field has the height it was given, not its value's */
export function hasExactHeight(node: BmUiNode | NewNode): boolean {
  return node.kind === 'input' && 'exactHeight' in node && node.exactHeight === true;
}

/** A field's text as its lines, whichever line breaks it uses */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/** The lines a List field shows when it grows with them: at least 3, at most `maxRows` */
export function listFieldRows(lines: number, maxRows = 12): number {
  return Math.min(maxRows, Math.max(3, lines));
}

/** The height of a List input's field that has none of its own, with this text in it */
export function listFieldHeight(text: string): number {
  return listFieldRows(splitLines(text).length) * LIST_LINE + LIST_FIELD_PAD;
}

/** What a node's own fields don't say of its size */
export interface SizeFacts {
  /** A source of the sheet by its id: an Input's field is as high as its value takes */
  sourceOf?: ((id: string) => SourceDoc | undefined) & {
    /** The size a node has on the screen, where it is known: it goes before any estimate */
    drawn?: (node: BmUiNode, wired?: Wired) => { width: number; height: number } | undefined;
  };
  /** The node's ports that have a wire: a wired option's row and a wired output's are always drawn */
  wired?: Wired;
  /** A Chain input with its values unfolded */
  valuesOpen?: boolean;
  /** A Request that is made from another one (`isAfterRequest`), which has a row more */
  isAfter?: boolean;
}

/** The line under an Input's field that says its bytes aren't text in its encoding */
const FIELD_NOTE = 20;

/** An Input's field, as high as its value takes it up to `most`, or `most` itself */
function inputFieldHeight(
  ref: SourceDoc | undefined,
  width: number,
  most: number,
  exact: boolean
): number {
  if (!ref) return exact ? most : FIELD_LEAST;
  const { mode, encoding } = lookOf(ref);
  if (exact) {
    const isRead = ref.kind === 'data' && ref.mode === 'inline' && mode === 'text';
    return most + (isRead && (ref as InlineDataDoc).form !== 'text' ? FIELD_NOTE : 0);
  }
  const field = width - 2;
  if (ref.kind !== 'data') return most;
  if (ref.mode === 'embedded')
    // Its text is in its entry, which isn't read for this: it's given all the room it may take
    return mode === 'hex' ? hexFieldLayout(Number(ref.size) || 0, field, most).height : most;
  const inline = ref as InlineDataDoc;
  const isText = inline.form === 'text';
  if (mode === 'text' && isText) return textHeightIn(inline.value, field, most);
  const bytes = inlineBytes(inline);
  if (!bytes) return most;
  if (mode === 'hex') return hexFieldLayout(bytes.length, field, most).height;
  const read = encodingOf(encoding);
  return read?.ready ? textHeightIn(read.decode(bytes).text, field, most) + FIELD_NOTE : most;
}

/** A List input's lines, or none where they aren't in the manifest itself */
function listText(ref: SourceDoc | undefined): string | null {
  if (!ref) return '';
  const bytes =
    ref.kind === 'data' && ref.mode === 'inline' ? inlineBytes(ref as InlineDataDoc) : null;
  return bytes && new TextDecoder().decode(bytes);
}

/** A File node without a file */
const FILE_SIZE = { width: 300, height: 134 };
/** The widest its line of name, size and mode gets: the name is cut there */
const FILE_LINE = 320;
const FILE_SIDES = 34;
/** The words that say why a file isn't read: their lines' height and width, and their padding */
const REASON = { line: 18, width: 268, padding: 6 };

/**
 * A File node as wide as its line. Whether a linked file will be read isn't known before it is: the
 * node is given the room of the words that say it wasn't, the longest of those for a file that is
 * gone and one that the browser can't open again
 */
function fileSize(ref: SourceDoc | undefined): { width: number; height: number } {
  if (ref?.kind !== 'file') return FILE_SIZE;
  const { mode, name, size, fingerprint } = ref as {
    mode?: string;
    name?: string;
    size?: number;
    fingerprint?: { size?: number };
  };
  const linked = mode === 'linked';
  const said = [
    name ?? '',
    formatSize(size ?? fingerprint?.size ?? 0),
    i18n.t(`tools.bitsmixer.nodes.file.${linked ? 'linked' : 'embedded'}`),
  ].join(' · ');
  const width = Math.min(FILE_LINE, Math.ceil(textWidth(said, 14))) + FILE_SIDES;
  const reasons = !linked
    ? []
    : [
        unreadSourceLine({ ref, state: 'missing' }),
        unreadSourceLine({ ref, state: 'unsupported-here', why: 'pickAgain' }),
      ].map(({ key, values }) => {
        const text = i18n.t(`tools.bitsmixer.sources.${key}` as TranslationKey, values);
        return wrappedLines(`${text}`, 12, REASON.width) * REASON.line + REASON.padding;
      });
  return {
    width: Math.max(FILE_SIZE.width, width),
    height: FILE_SIZE.height + Math.max(0, ...reasons),
  };
}

/**
 * What is under a Tree view's rows: its pins, or the line that says a row can be pinned, which is
 * there once a value reaches it
 */
const PINS = { heading: 32, row: 28, hint: 33 };

function pinsHeight(pins: number): number {
  return pins ? PINS.heading + pins * PINS.row : PINS.hint;
}

/** The rows an op's or a chain's node is drawn with; null for another kind, and for the Template */
export function rowsOf(node: BmUiNode | NewNode, wired?: Wired): NodeRows | null {
  if (node.kind === 'chain')
    return 'definition' in node
      ? chainRows(node.definition, node.params, node.forms, wired)
      : chainRows(node.version, {});
  if (node.kind !== 'op' || node.op === TEMPLATE_OP) return null;
  return 'id' in node
    ? opRowsOf(node.op, node.params, node.forms, node.advanced, wired)
    : opRowsOf(node.op, node.params ?? {});
}

/** The views' first sizes, under their header; each keeps its own once it's made */
const VIEW_SIZES = {
  'monitor.text': TEXT_MONITOR_DEFAULT_SIZE,
  'monitor.entropy': ENTROPY_MONITOR_DEFAULT_SIZE,
  'monitor.image': IMAGE_MONITOR_DEFAULT_SIZE,
  'monitor.hex': HEX_MONITOR_DEFAULT_SIZE,
  'monitor.report': DIFF_MONITOR_DEFAULT_SIZE,
  'monitor.diff': DIFF_MONITOR_DEFAULT_SIZE,
  'monitor.check': CHECK_MONITOR_DEFAULT_SIZE,
  tree: TREE_NODE_DEFAULT_SIZE,
} as const;

/** A node's size before it's drawn, as the canvas will draw it: never much less, and little more */
export function estimatedSize(
  node: BmUiNode | NewNode,
  { sourceOf, wired, valuesOpen = false, isAfter = false }: SizeFacts = {}
): { width: number; height: number } {
  const drawn = 'id' in node ? sourceOf?.drawn?.(node, wired) : undefined;
  if (drawn) return drawn;
  // A width or a height of the node's own
  const own = (side: 'width' | 'height', usual: number): number =>
    (side in node && (node as Partial<Record<'width' | 'height', number>>)[side]) || usual;
  const source = 'source' in node && node.source ? sourceOf?.(node.source) : undefined;
  switch (node.kind) {
    case 'op': {
      if (node.op === TEMPLATE_OP) {
        const slots = templateRules(node.params ?? {}).length;
        return {
          width: own('width', TEMPLATE_DEFAULT_SIZE.width),
          height:
            own('height', TEMPLATE_DEFAULT_SIZE.height) +
            TEMPLATE_PARTS_HEIGHT +
            Math.max(1, slots) * ROW,
        };
      }
      const { width, height } = rowsOf(node, wired) ?? { width: OP_NODE_MIN_WIDTH, height: 170 };
      return { width, height };
    }
    case 'chain': {
      const { width, height } = rowsOf(node, wired) as NodeRows;
      return { width, height };
    }
    case 'chainOutput':
      return chainPortSize('', false);
    case 'chainInput':
      return chainPortSize('raw' in node ? node.raw.valueType : 'bytes', valuesOpen);
    case 'file':
      return fileSize(source);
    case 'input': {
      const width = own('width', INPUT_DEFAULT_SIZE.width);
      const field = inputFieldHeight(
        source,
        width,
        own('height', INPUT_DEFAULT_SIZE.height),
        hasExactHeight(node)
      );
      return { width, height: NODE_HEADER + FIELD_BAR_HEIGHT + field + STRIP };
    }
    case 'input.number':
      return { width: 300, height: 162 };
    case 'secret':
      return { width: 300, height: 167 };
    case 'variables': {
      const isPlaced = 'id' in node;
      const rows = (isPlaced && node.definition?.variables.length) || 0;
      // The empty row after them
      const all = rows + 1 + (isPlaced && hasEnvironmentRow(node) ? 1 : 0);
      return { width: VARIABLES_WIDTH, height: NODE_HEADER + VARIABLES_PAD + all * VARIABLES_ROW };
    }
    case 'request.http': {
      const isNew = !('address' in node);
      const names = isNew ? 0 : requestNames(node).length;
      const hasRedirects = !isNew && showsOutput('redirects', node, port => !!wired?.has(port));
      return {
        width: REQUEST_WIDTH,
        height:
          REQUEST_HEIGHT +
          names * REQUEST_ROW +
          (isAfter ? REQUEST_AFTER : 0) +
          (hasRedirects ? REQUEST_OUTPUT : 0),
      };
    }
    case 'input.list': {
      const text = listText(source);
      const lines =
        text === null
          ? listFieldRows(Infinity) * LIST_LINE + LIST_FIELD_PAD
          : listFieldHeight(text);
      const rows = LIST_TYPE_ROW + ('itemType' in node && node.itemType === 'number' ? 92 : 0);
      return {
        width: own('width', INPUT_DEFAULT_SIZE.width),
        height: NODE_HEADER + rows + own('height', lines) + STRIP,
      };
    }
    case 'opaque':
      return { width: 220, height: 80 };
    case 'reroute':
      return { width: JUNCTION_SIZE, height: JUNCTION_SIZE };
    case 'monitor.save':
      // Its bar, and the line that says what it wrote or why it can't
      return { width: 400, height: 86 };
    case 'monitor.tree':
      return {
        width: own('width', TREE_MONITOR_DEFAULT_SIZE.width),
        height:
          own('height', TREE_MONITOR_DEFAULT_SIZE.height) +
          NODE_HEADER +
          pinsHeight('pins' in node ? node.pins.length : 0),
      };
    default: {
      const view = VIEW_SIZES[node.kind];
      return { width: own('width', view.width), height: own('height', view.height) + NODE_HEADER };
    }
  }
}
