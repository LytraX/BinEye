/**
 * The drawn nodes' sizes, all from fixed row heights and the number of characters in them. The
 * stylesheet (src-app/features/docs/drawing.module.scss) has the same heights; widths allow for the
 * widest of the fonts the app falls back to.
 */
import type { DrawnNode, DrawnPort, DrawnValue } from './drawing';
import type { NodeSize } from './drawing-layout';
import { isTextArt, textColumns, wrapValue } from './text-format';

export const HEADER = 24;
export const ROW = 28;
export const STRIP = 34;
export const BODY_TOP = 6;
export const BODY_BOTTOM = 4;
export const LINE = 18;
export const VALUE_PADDING = 8;
/** A picture above the line that says what it is */
export const PICTURE = 108;
/** The line that shows or folds a long value's rest */
export const FOLD_ROW = 24;
/** A wire's bend */
export const DOT = 32;
/** The corner's symbol, beside the first row */
const MARK = 40;
export const DRAWING_GAP = { x: 52, y: 20 };

/** How many lines of a value show before the rest folds */
export const VALUE_LINES = 7;
const VALUE_COLUMNS = 38;
const HEX_PAIRS = 12;

/** Monospace, the labels' and the types' characters, in px */
const MONO = 7.25;
const LABEL = 7.6;
const SMALL = 6.6;
const SIDES = 32;
/** Between a parameter's name and its value, with room for a name of wide letters */
const PARAM_GAP = 24;
/** Between a port's name and its type */
const PORT_GAP = 16;
/** What an m or a w of an input's name takes past the other letters; an output's is in smaller type */
const WIDE = 7;
const OP_WIDTH = { least: 150, most: 330 };
/** A value's node is as wide as its lines; its title widens it to this and is cut past it */
const VALUE_TITLE_MOST = 210;
const VALUE_WIDTH = { least: 150, most: 304 };

/** A value's lines as a node shows them: hex in pairs, a long line cut, text art whole */
export function valueLines({ form, text, note }: DrawnValue): string[] {
  // An empty list: the note says so
  if (!text && note) return [];
  if (form === 'rows' || form === 'picture') return text.split('\n');
  if (form === 'text') return wrapValue(text, VALUE_COLUMNS);
  return text.split('\n').flatMap(hex => {
    const pairs = hex.match(/../g) ?? [];
    const lines: string[] = [];
    for (let i = 0; i < pairs.length; i += HEX_PAIRS)
      lines.push(pairs.slice(i, i + HEX_PAIRS).join(' '));
    return lines.length ? lines : [''];
  });
}

/** What a value's node shows of it: its lines, and how many it has when some can fold */
export function shownLines(node: DrawnNode, open: boolean): { lines: string[]; folds: boolean } {
  const lines = node.value ? valueLines(node.value) : [];
  // One line more than the limit isn't worth a button of its own
  const folds = lines.length > VALUE_LINES + 1;
  return { lines: folds && !open ? lines.slice(0, VALUE_LINES) : lines, folds };
}

/** An error's words in a result's node, between words */
export const ERROR_COLUMNS = 34;

const clamp = (value: number, least: number, most: number) =>
  Math.ceil(Math.min(most, Math.max(least, value)));

const portWidth = ({ label, words }: DrawnPort) =>
  textColumns(label) * LABEL + textColumns(words) * SMALL + SIDES + PORT_GAP;

const wideLetters = ({ label }: DrawnPort) => (label.match(/[mw]/gi)?.length ?? 0) * WIDE;

const titleWidth = (node: DrawnNode) => textColumns(node.title) * LABEL + SIDES;

/** The outputs that have a strip of their own; one without words stands beside the value */
export const stripsOf = ({ outputs }: DrawnNode): DrawnPort[] =>
  outputs.filter(port => port.label || port.words);

/** A value's frame, and the width of its lines; an error's are counted where it's drawn */
function valueSize(node: DrawnNode, open: boolean, errorLines: number) {
  const { lines, folds } = shownLines(node, open);
  const note = node.value?.note;
  const count =
    (node.error === undefined ? Math.max(note ? 0 : 1, lines.length) : errorLines) + (note ? 1 : 0);
  // An error is in words, which are narrower than a value's characters
  const widest = node.value
    ? Math.max(...[...valueLines(node.value), ...(note ? [note] : [])].map(textColumns)) * MONO
    : ERROR_COLUMNS * SMALL;
  return {
    height:
      2 * VALUE_PADDING +
      count * LINE +
      (folds ? FOLD_ROW : 0) +
      (node.value?.form === 'picture' ? PICTURE : 0),
    width: widest + 26,
  };
}

export function drawnSize(node: DrawnNode, open = false, errorLines = 0): NodeSize {
  if (node.kind === 'dot') return { width: DOT, height: DOT, portY: () => DOT / 2 };
  const strips = stripsOf(node);
  const stripY = (port: string) => (strips.findIndex(strip => strip.id === port) + 0.5) * STRIP;
  const value = valueSize(node, open, errorLines);
  if (node.kind === 'op') {
    const rows = [...node.inputs, ...node.params];
    const body =
      HEADER +
      BODY_TOP +
      rows.length * ROW +
      (node.more ? ROW : 0) +
      BODY_BOTTOM +
      (node.value ? value.height : 0);
    const rowsWidth = node.value?.form === 'rows' ? value.width : 0;
    const width = Math.max(
      titleWidth(node),
      node.value ? value.width : 0,
      node.mark && rows.length ? textColumns(rows[0].label) * LABEL + SIDES + MARK : 0,
      ...node.inputs.map(p => portWidth(p) + wideLetters(p)),
      ...node.outputs.map(portWidth),
      ...node.params.map(
        p => textColumns(p.label) * LABEL + textColumns(p.value ?? '') * MONO + SIDES + PARAM_GAP
      )
    );
    return {
      // Rows aren't wrapped, so the node is as wide as they are
      width: clamp(width, OP_WIDTH.least, Math.max(OP_WIDTH.most, rowsWidth)),
      height: body + strips.length * STRIP,
      portY: (port, side) =>
        side === 'in'
          ? HEADER + BODY_TOP + (rows.findIndex(row => row.id === port) + 0.5) * ROW
          : body + stripY(port),
    };
  }
  const whole = node.value?.form === 'rows' || isTextArt(node.value?.text ?? '');
  const most = whole ? Infinity : VALUE_WIDTH.most;
  return {
    width: clamp(
      Math.max(Math.min(titleWidth(node), VALUE_TITLE_MOST), value.width),
      VALUE_WIDTH.least,
      most
    ),
    height: HEADER + value.height + strips.length * STRIP,
    portY: port =>
      strips.some(strip => strip.id === port)
        ? HEADER + value.height + stripY(port)
        : HEADER + VALUE_PADDING + LINE / 2,
  };
}
