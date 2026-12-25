/**
 * The Diff monitor's view (UI.md, "The Diff monitor"): its rows on one canvas, drawn as the Text and
 * Hex views draw theirs (`prepareCanvas`, their font, colours and scrollbar), only the rows shown.
 *
 * - **Lines:** A's and B's line numbers in the gutter, then `−` on red for a removed line, `+` on
 *   green for an added one, the changed characters of a pair marked brighter; a fold row
 *   ("⋯ 214 unchanged lines") that a click opens. A line is one row: a long one scrolls sideways
 *   (Shift and the wheel, or a sideways wheel).
 * - **Bytes:** the Hex view's columns (offset, bytes, characters); a differing row twice, A's over
 *   B's, the differing bytes marked; identical rows folded; the size difference after the last.
 *
 * The wheel and the keys scroll rows; the scrollbar stands for the rows.
 */
import React, { memo, useEffect, useLayoutEffect, useRef } from 'react';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { themeColor } from '@shared/theme/theme';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { HEX_COLORS, HEX_FONT, xAsciiOf, xHexOf } from '@/bitsmixer/features/hex/hex-render';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import { type HexLayout } from '@shared/tools/bitsmixer/hex-layout';
import { thumbOf } from '@/bitsmixer/features/hex/hex-windows';
import { asciiOf } from '@shared/tools/bitsmixer/byte-text';
import { hexOffset, hexPairs } from '@shared/utils/hex';
import styles from '@/bitsmixer/features/hex/hex-view.module.scss';
import type { ByteRow, LineCell, LineRow, Marks } from './diff-model';
import { coverForDrag } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';

export const SCROLLBAR_WIDTH = 10;
const PAD_TOP = 3;
const PAD_X = 8;

export const DIFF_COLORS = {
  view: HEX_COLORS.view,
  text: HEX_COLORS.byte,
  number: HEX_COLORS.offset,
  rule: HEX_COLORS.rule,
  pending: HEX_COLORS.pending,
  control: HEX_COLORS.pending,
  removed: themeColor('tools.bitsmixer.diff.removed'),
  removedGround: themeColor('tools.bitsmixer.diff.removedGround'),
  removedMark: themeColor('tools.bitsmixer.diff.removedMark'),
  added: themeColor('tools.bitsmixer.diff.added'),
  addedGround: themeColor('tools.bitsmixer.diff.addedGround'),
  addedMark: themeColor('tools.bitsmixer.diff.addedMark'),
  fold: themeColor('tools.bitsmixer.diff.fold'),
  foldGround: themeColor('tools.bitsmixer.diff.foldGround'),
};

/** A line as the view draws it: its cells, and its marked characters in a pair */
export interface DrawnLine {
  cells: LineCell[];
  marks: Marks;
  /** Cut at the view's limit: drawn with a trailing `…` */
  cut: boolean;
}

/** A row as drawn, for the e2e checks (`bmRows` on the canvas) */
export interface DrawnDiffRow {
  kind: string;
  a: number | null;
  b: number | null;
  text: string;
  marked: string;
}

type DiffCanvas = HTMLCanvasElement & { bmRows?: DrawnDiffRow[]; bmTop?: number };

export interface DiffWords {
  unchanged: (n: number) => string;
  identical: (n: number) => string;
  stopped: (a: number, b: number) => string;
  longer: string;
  cut: string;
}

interface DiffViewProps {
  width: number;
  height: number;
  charWidth: number;
  count: number;
  top: number;
  onTop: (top: number) => void;
  /** Lines: the columns scrolled sideways */
  left: number;
  onLeft: (left: number) => void;
  words: DiffWords;
  onUnfold: (row: number) => void;
  /** Changes when a line or a block arrives: the view draws again */
  version: number;
  lines?: {
    rowAt: (i: number) => LineRow | undefined;
    /** Line numbers' digits */
    digits: number;
    /** A line as drawn, its read's failure, or undefined while it's read */
    line: (side: 'a' | 'b', n: number, pair: number | null) => DrawnLine | string | undefined;
  };
  bytes?: {
    rowAt: (i: number) => ByteRow | undefined;
    layout: HexLayout;
    /** A row's bytes of a side, its read's failure, or undefined while they're read */
    row: (side: 'a' | 'b', row: number) => Uint8Array | string | undefined;
  };
}

/** How many rows fit in a view of this height */
export function diffRowsFor(height: number): number {
  return Math.max(1, Math.floor((height - PAD_TOP) / ROW_HEIGHT));
}

interface DiffDrawing
  extends Pick<
    DiffViewProps,
    'height' | 'charWidth' | 'count' | 'left' | 'words' | 'lines' | 'bytes'
  > {
  canvasWidth: number;
  /** How many rows fit, and the first one */
  shown: number;
  first: number;
  textX: number;
}

/** Draws the rows shown; returns what it drew */
export function drawDiffRows(
  ctx: DrawingContext,
  {
    canvasWidth,
    height,
    charWidth: cw,
    count,
    shown,
    first,
    left,
    textX,
    words,
    lines,
    bytes,
  }: DiffDrawing
): DrawnDiffRow[] {
  ctx.font = HEX_FONT;
  ctx.textBaseline = 'middle';
  const drawn: DrawnDiffRow[] = [];
  const ground = (color: string, y: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, y, canvasWidth, ROW_HEIGHT);
  };
  const note = (text: string, y: number, mid: number, color = DIFF_COLORS.fold) => {
    ground(DIFF_COLORS.foldGround, y);
    ctx.fillStyle = color;
    ctx.fillText(text, textX, mid);
  };
  for (let i = 0; i < shown && first + i < count; i++) {
    const y = PAD_TOP + i * ROW_HEIGHT;
    const mid = y + ROW_HEIGHT / 2;
    if (lines) {
      const row = lines.rowAt(first + i);
      if (!row) continue;
      if (row.kind === 'fold') {
        const text = words.unchanged(row.lines);
        note(text, y, mid);
        drawn.push({ kind: 'fold', a: row.a, b: row.b, text, marked: '' });
        continue;
      }
      if (row.kind === 'stop') {
        const text = words.stopped(row.a + 1, row.b + 1);
        note(text, y, mid, DIFF_COLORS.text);
        drawn.push({ kind: 'stop', a: row.a, b: row.b, text, marked: '' });
        continue;
      }
      const a = row.kind === 'add' ? null : row.a;
      const b = row.kind === 'del' ? null : row.b;
      if (row.kind !== 'same') {
        ground(row.kind === 'del' ? DIFF_COLORS.removedGround : DIFF_COLORS.addedGround, y);
      }
      // The gutter: A's number, B's, and the sign
      ctx.fillStyle = DIFF_COLORS.number;
      const d = lines.digits;
      if (a !== null) {
        const t = String(a + 1);
        ctx.fillText(t, PAD_X + (d - t.length) * cw, mid);
      }
      if (b !== null) {
        const t = String(b + 1);
        ctx.fillText(t, PAD_X + (d * 2 + 1 - t.length) * cw, mid);
      }
      const sign = row.kind === 'del' ? '−' : row.kind === 'add' ? '+' : '';
      if (sign) {
        ctx.fillStyle = row.kind === 'del' ? DIFF_COLORS.removed : DIFF_COLORS.added;
        ctx.fillText(sign, PAD_X * 2 + (d * 2 + 1) * cw, mid);
      }
      const side = row.kind === 'add' ? 'b' : 'a';
      const n = row.kind === 'add' ? row.b : row.a;
      const pair = row.kind === 'same' ? null : row.pair;
      const line = lines.line(side, n, pair);
      let text = '';
      let marked = '';
      if (!line) {
        ctx.fillStyle = DIFF_COLORS.pending;
        ctx.fillText('··', textX, mid);
      } else if (typeof line === 'string') {
        // The line couldn't be read: its failure in its place
        text = line;
        ctx.fillStyle = DIFF_COLORS.removed;
        ctx.fillText(line, textX, mid);
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.rect(textX, y, canvasWidth - textX, ROW_HEIGHT);
        ctx.clip();
        const markColor = row.kind === 'del' ? DIFF_COLORS.removedMark : DIFF_COLORS.addedMark;
        let m = 0;
        line.cells.forEach((c, k) => {
          const x = textX + (c.col - left) * cw;
          while (m < line.marks.length && line.marks[m][1] <= k) m++;
          const isMarked = m < line.marks.length && line.marks[m][0] <= k;
          if (isMarked) marked += c.key;
          text += c.text || '\t';
          if (x + c.width * cw < textX || x > canvasWidth) return;
          if (isMarked) {
            ctx.fillStyle = markColor;
            ctx.fillRect(x, y + 1, c.width * cw, ROW_HEIGHT - 2);
          }
          if (!c.text) return;
          ctx.fillStyle = c.control || c.bad ? DIFF_COLORS.control : DIFF_COLORS.text;
          if (c.bad) ctx.fillStyle = DIFF_COLORS.removed;
          ctx.fillText(c.text, x, mid);
        });
        if (line.cut) {
          const lastCell = line.cells[line.cells.length - 1];
          const x = textX + ((lastCell ? lastCell.col + lastCell.width : 0) - left) * cw;
          ctx.fillStyle = DIFF_COLORS.pending;
          ctx.fillText('…', x, mid);
        }
        ctx.restore();
      }
      drawn.push({ kind: row.kind, a, b, text, marked });
      continue;
    }
    if (bytes) {
      const row = bytes.rowAt(first + i);
      if (!row) continue;
      if (row.kind === 'fold') {
        const text = words.identical(row.rows);
        note(text, y, mid);
        drawn.push({ kind: 'fold', a: row.row, b: row.row, text, marked: '' });
        continue;
      }
      if (row.kind === 'note') {
        const text = row.note === 'longer' ? words.longer : words.cut;
        note(text, y, mid, DIFF_COLORS.text);
        drawn.push({ kind: 'note', a: null, b: null, text, marked: '' });
        continue;
      }
      const l = bytes.layout;
      const offset = row.row * l.rowBytes;
      const side = row.kind === 'b' ? 'b' : 'a';
      const read = bytes.row(side, row.row);
      const otherRead = row.kind === 'same' ? read : bytes.row(side === 'a' ? 'b' : 'a', row.row);
      const mine = typeof read === 'string' ? undefined : read;
      // The other side's bytes, once read: no byte is marked before both sides are
      const other = typeof otherRead === 'string' ? undefined : otherRead;
      if (row.kind !== 'same') {
        ground(row.kind === 'a' ? DIFF_COLORS.removedGround : DIFF_COLORS.addedGround, y);
        ctx.fillStyle = row.kind === 'a' ? DIFF_COLORS.removed : DIFF_COLORS.added;
        ctx.fillText(row.kind === 'a' ? 'A' : 'B', PAD_X, mid);
      }
      ctx.fillStyle = DIFF_COLORS.number;
      ctx.fillText(hexOffset(offset, l.hex - 2), PAD_X + cw * 2, mid);
      if (typeof read === 'string') {
        // The row couldn't be read: its failure in its place
        ctx.fillStyle = DIFF_COLORS.removed;
        ctx.fillText(read, xHexOf(l, cw, 0) + cw * 2, mid);
        drawn.push({ kind: row.kind, a: row.row, b: row.row, text: read, marked: '' });
        continue;
      }
      // As the Hex view writes them: lowercase pairs
      const pairs = mine ? hexPairs(mine).split(' ') : [];
      const markColor = row.kind === 'a' ? DIFF_COLORS.removedMark : DIFF_COLORS.addedMark;
      const differs = (k: number) =>
        !!mine && row.kind !== 'same' && !!other && (k >= other.length || other[k] !== mine[k]);
      // The marks of a column one after the other, so that an export can join those that touch
      ctx.fillStyle = markColor;
      for (let k = 0; mine && k < Math.min(mine.length, l.rowBytes); k++) {
        const xh = xHexOf(l, cw, k) + cw * 2;
        if (differs(k)) ctx.fillRect(xh - cw / 4, y + 1, cw * 2.5, ROW_HEIGHT - 2);
      }
      for (let k = 0; mine && k < Math.min(mine.length, l.rowBytes); k++) {
        if (differs(k)) ctx.fillRect(xAsciiOf(l, cw, k) + cw * 2, y + 1, cw, ROW_HEIGHT - 2);
      }
      let text = '';
      let marked = '';
      for (let k = 0; k < l.rowBytes; k++) {
        const xh = xHexOf(l, cw, k) + cw * 2;
        const xa = xAsciiOf(l, cw, k) + cw * 2;
        if (!mine) {
          ctx.fillStyle = DIFF_COLORS.pending;
          ctx.fillText('··', xh, mid);
          continue;
        }
        if (k >= mine.length) {
          // Past this side's end, while the other side goes on: marked empty
          if (other && mine && k < other.length && row.kind !== 'same') {
            ctx.fillStyle = markColor;
            ctx.fillRect(xh - cw / 4, y + 1, cw * 2.5, ROW_HEIGHT - 2);
          }
          continue;
        }
        const v = mine[k];
        const mark = differs(k);
        if (mark) marked += pairs[k];
        // A marked zero in the text's colour: the zero's dim one doesn't show on the mark
        ctx.fillStyle = v === 0 && !mark ? HEX_COLORS.zero : DIFF_COLORS.text;
        ctx.fillText(pairs[k], xh, mid);
        ctx.fillStyle = HEX_COLORS.ascii;
        ctx.fillText(asciiOf(v), xa, mid);
        text += pairs[k];
      }
      drawn.push({ kind: row.kind, a: row.row, b: row.row, text, marked });
    }
  }
  // Lines: the gutter's rule, between the numbers and the signs
  if (lines) {
    ctx.fillStyle = DIFF_COLORS.rule;
    ctx.fillRect(textX - PAD_X / 2 - 2 * cw, 0, 1, height);
  }
  return drawn;
}

function DiffViewComponent({
  width,
  height,
  charWidth: cw,
  count,
  top,
  onTop,
  left,
  onLeft,
  words,
  onUnfold,
  version,
  lines,
  bytes,
}: DiffViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale();
  const shown = diffRowsFor(height);
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const maxTop = Math.max(0, count - shown);
  const first = Math.min(top, maxTop);
  // Lines: the gutter holds both numbers and the sign; bytes: the side's letter and the offset
  const gutterChars = lines ? lines.digits * 2 + 1 : 1;
  const textX = PAD_X * 2 + gutterChars * cw + (lines ? 2 * cw : 0);

  useEffect(() => {
    if (top > maxTop) onTop(maxTop);
  }, [top, maxTop, onTop]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current as DiffCanvas | null;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, canvasWidth, height, scale);
    if (!ctx) return;
    const drawing = {
      canvasWidth,
      height,
      charWidth: cw,
      count,
      shown,
      first,
      left,
      textX,
      words,
      lines,
      bytes,
    };
    const drawn = drawDiffRows(ctx, drawing);
    registerCanvasExport(canvas, svg => drawDiffRows(svg, drawing), { textRuns: true });
    canvas.bmRows = drawn;
    canvas.bmTop = first;
  }, [
    canvasWidth,
    height,
    scale,
    cw,
    first,
    shown,
    count,
    left,
    lines,
    bytes,
    words,
    version,
    textX,
  ]);

  // The wheel scrolls rows (Shift, or a sideways wheel: columns), here and never the canvas's zoom
  const latest = useRef({ first, left, onTop, onLeft, shown, maxTop });
  latest.current = { first, left, onTop, onLeft, shown, maxTop };
  const rest = useRef({ y: 0, x: 0 });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const l = latest.current;
      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? ROW_HEIGHT
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? l.shown * ROW_HEIGHT
            : 1;
      const sideways = e.shiftKey ? e.deltaY : e.deltaX;
      if (sideways) {
        rest.current.x += (sideways * unit) / (ROW_HEIGHT / 2);
        const step = Math.trunc(rest.current.x);
        rest.current.x -= step;
        if (step) l.onLeft(Math.max(0, l.left + step * 2));
        if (e.shiftKey) return;
      }
      rest.current.y += (e.deltaY * unit) / ROW_HEIGHT;
      const step = Math.trunc(rest.current.y);
      if (!step) return;
      rest.current.y -= step;
      l.onTop(Math.max(0, Math.min(l.maxTop, l.first + step)));
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const by: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: shown - 1,
      PageUp: -(shown - 1),
      Home: -Infinity,
      End: Infinity,
    };
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      onLeft(Math.max(0, left + (e.key === 'ArrowLeft' ? -4 : 4)));
      return;
    }
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onTop(Math.max(0, Math.min(maxTop, first + d)));
  };

  const rowAtY = (clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const zoom = rect.height / height || 1;
    const i = Math.floor(((clientY - rect.top) / zoom - PAD_TOP) / ROW_HEIGHT);
    return i >= 0 && i < shown && first + i < count ? first + i : null;
  };
  const isFold = (i: number | null) =>
    i !== null &&
    (lines ? lines.rowAt(i)?.kind === 'fold' : bytes ? bytes.rowAt(i)?.kind === 'fold' : false);

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    rootRef.current?.focus();
    const i = rowAtY(e.clientY);
    if (i !== null && isFold(i)) onUnfold(i);
  };
  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.currentTarget.style.cursor = isFold(rowAtY(e.clientY)) ? 'pointer' : 'default';
  };

  // The scrollbar: the rows shown of all of them
  const track = height;
  const thumb = thumbOf({ firstRow: first, rows: shown }, count, track);
  const scrollable = count > shown;
  const topFor = (y: number) => {
    const free = track - thumb.height;
    if (free <= 0) return 0;
    return Math.round((Math.max(0, Math.min(free, y)) / free) * maxTop);
  };
  const onThumbDown = (e: React.MouseEvent) => {
    const win = ownerWindowOf(e.currentTarget as Node);
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startTop = thumb.top;
    const zoom = (trackRef.current?.getBoundingClientRect().height ?? track) / track;
    const uncover = coverForDrag(e.currentTarget, 'default');
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      onTop(topFor(startTop + (ev.clientY - startY) / zoom));
    };
    const end = () => {
      uncover();
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', end);
      win.removeEventListener('blur', end);
    };
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', end);
    win.addEventListener('blur', end);
  };
  const onTrackDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    onTop(topFor(((e.clientY - rect.top) / rect.height) * track - thumb.height / 2));
  };

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={{ width, height, backgroundColor: DIFF_COLORS.view }}
      tabIndex={0}
      onKeyDown={onKeyDown}
      // A press in the view is the view's: it doesn't start a pan of the canvas
      onMouseDown={e => e.stopPropagation()}
    >
      <canvas
        data-node-control
        ref={canvasRef}
        data-bm-diff-canvas
        className={styles.canvas}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
      />
      <div
        data-node-control
        ref={trackRef}
        className={styles.track}
        style={{ width: SCROLLBAR_WIDTH, visibility: scrollable ? 'visible' : 'hidden' }}
        onMouseDown={onTrackDown}
      >
        <div
          data-node-control
          className={styles.thumb}
          style={{ top: thumb.top, height: thumb.height }}
          onMouseDown={onThumbDown}
        />
      </div>
    </div>
  );
}

export const DiffView = memo(DiffViewComponent);
