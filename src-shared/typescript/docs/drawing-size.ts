/**
 * The drawn nodes' sizes, all from fixed row heights and the number of characters in them. The
 * stylesheet (src-app/features/docs/drawing.module.scss) has the same heights; widths allow for the
 * widest of the fonts the app falls back to.
 */
import type { DrawnNode, DrawnValue } from './drawing';
import type { NodeSize } from './drawing-layout';
import { isTextArt, textColumns, wrapValue } from './text-format';

export const HEADER = 24;
export const ROW = 28;
export const STRIP = 34;
export const BODY_TOP = 6;
export const BODY_BOTTOM = 4;
export const LINE = 18;
export const VALUE_PADDING = 8;
/** The line that shows or folds a long value's rest */
export const FOLD_ROW = 24;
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
const OP_WIDTH = { least: 150, most: 330 };
/** A value's node is as wide as its lines; its title widens it to this and is cut past it */
const VALUE_TITLE_MOST = 210;
const VALUE_WIDTH = { least: 150, most: 304 };

/** A value's lines as a node shows them: hex in pairs, a long line cut, text art whole */
export function valueLines({ form, text }: DrawnValue): string[] {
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

const titleWidth = (node: DrawnNode) => textColumns(node.title) * LABEL + SIDES;

export function drawnSize(node: DrawnNode, open = false, errorLines = 0): NodeSize {
  if (node.kind === 'op') {
    const rows = [...node.inputs, ...node.params];
    const body = HEADER + BODY_TOP + rows.length * ROW + (node.more ? ROW : 0) + BODY_BOTTOM;
    const width = Math.max(
      titleWidth(node),
      ...[...node.inputs, ...node.outputs].map(
        p => textColumns(p.label) * LABEL + textColumns(p.words) * SMALL + SIDES + 16
      ),
      ...node.params.map(
        p => textColumns(p.label) * LABEL + textColumns(p.value ?? '') * MONO + SIDES + 16
      )
    );
    return {
      width: clamp(width, OP_WIDTH.least, OP_WIDTH.most),
      height: body + node.outputs.length * STRIP,
      portY: (port, side) =>
        side === 'in'
          ? HEADER + BODY_TOP + (rows.findIndex(row => row.id === port) + 0.5) * ROW
          : body + (node.outputs.findIndex(row => row.id === port) + 0.5) * STRIP,
    };
  }
  const { lines, folds } = shownLines(node, open);
  const count = node.error === undefined ? Math.max(1, lines.length) : errorLines;
  const value = HEADER + 2 * VALUE_PADDING + count * LINE + (folds ? FOLD_ROW : 0);
  const columns = node.value ? valueLines(node.value).map(textColumns) : [ERROR_COLUMNS];
  const strip = node.kind === 'input' ? STRIP : 0;
  const most = isTextArt(node.value?.text ?? '') ? Infinity : VALUE_WIDTH.most;
  return {
    width: clamp(
      Math.max(Math.min(titleWidth(node), VALUE_TITLE_MOST), Math.max(...columns) * MONO + 26),
      VALUE_WIDTH.least,
      most
    ),
    height: value + strip,
    portY: () => (strip ? value + STRIP / 2 : HEADER + VALUE_PADDING + LINE / 2),
  };
}
