/**
 * The text monitor's view (UI.md, "The text monitor"): line numbers and the text, wrapped, drawn on
 * one canvas as the hex view is (`prepareCanvas`, the theme's colours, no DOM per character).
 * Only the rows shown are laid out and drawn, from the blocks the monitor holds (`text-layout.ts`);
 * the rows' positions come from an anchor (`text-rows.ts`). The wheel and the keys scroll rows;
 * the scrollbar's thumb stands for the first row's byte offset in the value (its rows aren't
 * counted, so a byte offset is what's known); a drag selects text, Ctrl+C copies it. Block
 * elements (▀ ▄ █ and the like) fill their cells, so text art of them has no seams.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { drawnColors, useThemeMode } from '@ui/theme-mode';
import { HEX_COLORS, HEX_FONT } from '@/bitsmixer/features/hex/hex-render';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import { thumbOf } from '@/bitsmixer/features/hex/hex-windows';
import styles from '@/bitsmixer/features/hex/hex-view.module.scss';
import { fillBlockElement } from './block-elements';
import { offsetAtColumn } from './text-layout';
import { rowsFrom, type Anchor, type LayoutOf, type ShownRow } from './text-rows';
import type { LineIndex } from './use-line-index';
import { coverForDrag } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';
import { onOwnWheel } from '@ui/own-wheel';
import { letterOf } from '@shared/shortcuts/shortcuts';
import { themeCssColor } from '@shared/theme/theme';

export const SCROLLBAR_WIDTH = 10;
const PAD_TOP = 3;
const PAD_X = 8;

const COLORS = {
  view: HEX_COLORS.view,
  text: HEX_COLORS.byte,
  number: HEX_COLORS.offset,
  offset: HEX_COLORS.pending,
  rule: HEX_COLORS.rule,
  control: HEX_COLORS.pending,
  bad: themeCssColor('app.status.error'),
  badGround: themeCssColor('tools.bitsmixer.marks.drawnBadGround'),
  selection: HEX_COLORS.selection,
  wrap: HEX_COLORS.pending,
};

/** A row as drawn, for the e2e checks (`bmRows` on the canvas) */
export interface DrawnTextRow {
  /** Its line number, when it starts a line and the count before it is known */
  line: number | null;
  lineStart: boolean;
  start: number;
  end: number;
  text: string;
}
type TextCanvas = HTMLCanvasElement & {
  bmRows?: DrawnTextRow[];
  bmAnchor?: Anchor;
  /** Where the text starts, in CSS px from the canvas's left (the e2e checks' clicks) */
  bmTextX?: number;
  bmSelection?: Selection | null;
};

export interface Selection {
  from: number;
  to: number;
}

/** How many rows fit in a view of this height */
export function textRowsFor(height: number): number {
  return Math.max(1, Math.floor((height - PAD_TOP) / ROW_HEIGHT));
}

/** The gutter's width in characters: the line numbers' digits, or an offset's */
export function gutterChars(lines: number | null, extent: number): number {
  const numbers = lines !== null ? String(Math.max(1, lines + 1)).length : 0;
  const offsets = 2 + Math.max(4, Math.ceil(Math.log2(Math.max(2, extent)) / 4));
  return Math.max(numbers, offsets, 4);
}

/** The text's columns in a view `width` px wide */
export function textCols(width: number, gutter: number, cw: number): number {
  return Math.max(8, Math.floor((width - SCROLLBAR_WIDTH - PAD_X * 3 - gutter * cw) / cw));
}

interface TextDrawing {
  rows: readonly ShownRow[];
  height: number;
  charWidth: number;
  gutter: number;
  textX: number;
  index: LineIndex;
  selection: Selection | null;
}

/**
 * Draws the rows shown and their gutter; returns what it drew. Block elements' edges snap to the
 * device's pixels: `sx` and `sy` of them to a CSS pixel.
 */
export function drawTextRows(
  ctx: DrawingContext,
  { rows, height, charWidth, gutter, textX, index, selection }: TextDrawing,
  sx: number,
  sy: number
): DrawnTextRow[] {
  const C = drawnColors(COLORS);
  ctx.font = HEX_FONT;
  ctx.textBaseline = 'middle';
  const cw = charWidth;
  const snapX = (v: number) => Math.round(v * sx) / sx;
  const snapY = (v: number) => Math.round(v * sy) / sy;
  // The gutter's rule
  ctx.fillStyle = C.rule;
  ctx.fillRect(PAD_X + gutter * cw + PAD_X / 2, 0, 1, height);
  const sel = selection
    ? { from: Math.min(selection.from, selection.to), to: Math.max(selection.from, selection.to) }
    : null;
  const drawn: DrawnTextRow[] = [];
  rows.forEach((s: ShownRow, i) => {
    const y = PAD_TOP + i * ROW_HEIGHT;
    const mid = y + ROW_HEIGHT / 2;
    const row = s.row;
    // The gutter: the line's number, or its byte offset while the count isn't known
    let line: number | null = null;
    if (row.lineStart) {
      const before = index.before(s.block);
      if (before !== null) {
        line = before + row.newlinesBefore + 1;
        ctx.fillStyle = C.number;
        const t = String(line);
        ctx.fillText(t, PAD_X + (gutter - t.length) * cw, mid);
      } else {
        ctx.fillStyle = C.offset;
        const t = `0x${row.start.toString(16)}`;
        ctx.fillText(t, PAD_X + Math.max(0, gutter - t.length) * cw, mid);
      }
    } else if (row.cells.length) {
      // A row that goes on from the one above: a quiet mark
      ctx.fillStyle = C.wrap;
      ctx.fillText('↪', PAD_X + (gutter - 1) * cw, mid);
    }
    let text = '';
    for (const c of row.cells) {
      const x = textX + c.col * cw;
      const selected = !!sel && c.start >= sel.from && c.end <= sel.to;
      if (selected) {
        // On device pixels, so the cells' translucent bands meet without a seam or an overlap
        const left = snapX(x);
        const top = snapY(y);
        ctx.fillStyle = C.selection;
        ctx.fillRect(left, top, snapX(x + c.width * cw) - left, snapY(y + ROW_HEIGHT) - top);
      }
      if (c.bad) {
        ctx.fillStyle = C.badGround;
        ctx.fillRect(x, y + 1, c.width * cw, ROW_HEIGHT - 2);
        ctx.fillStyle = C.bad;
      } else {
        ctx.fillStyle = c.control ? C.control : C.text;
      }
      // A block element fills its cell (block-elements.ts), so text art's blocks meet; a
      // selected one has the selection's highlight over its blocks too (the rest of its cell
      // has it already), as it shows around other glyphs
      if (c.text && fillBlockElement(ctx, c.text, x, y, c.width * cw, ROW_HEIGHT, sx, sy)) {
        if (selected) {
          ctx.fillStyle = C.selection;
          fillBlockElement(ctx, c.text, x, y, c.width * cw, ROW_HEIGHT, sx, sy);
        }
      } else if (c.text) ctx.fillText(c.text, x, mid);
      text += c.text || (c.width ? '\t' : '');
    }
    drawn.push({ line, lineStart: row.lineStart, start: row.start, end: row.end, text });
  });
  return drawn;
}

interface TextViewProps {
  width: number;
  height: number;
  /** The width of a character, measured in the view's font */
  charWidth: number;
  gutter: number;
  anchor: Anchor;
  layoutOf: LayoutOf;
  lastBlock: number;
  extent: number;
  index: LineIndex;
  selection: Selection | null;
  /** Changes when any block's layout may have changed: the view draws again */
  version: number;
  onAnchor: (a: Anchor) => void;
  /** Moves the anchor by rows (the monitor knows the layouts) */
  onScroll: (by: number) => void;
  /** Jumps to a byte offset (the scrollbar) */
  onOffset: (offset: number) => void;
  onSelection: (s: Selection | null) => void;
  onCopy: () => void;
  onSelectAll: () => void;
}

function TextViewComponent({
  width,
  height,
  charWidth,
  gutter,
  anchor,
  layoutOf,
  lastBlock,
  extent,
  index,
  selection,
  version,
  onAnchor,
  onScroll,
  onOffset,
  onSelection,
  onCopy,
  onSelectAll,
}: TextViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale();
  const mode = useThemeMode();
  const count = textRowsFor(height);
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const shown = rowsFrom(anchor, count, layoutOf, lastBlock);
  const textX = PAD_X * 2 + gutter * charWidth;

  // The anchor the rows start at (moved up at the value's end) is the one kept
  useEffect(() => {
    if (shown.anchor.block !== anchor.block || shown.anchor.row !== anchor.row) {
      if (shown.rows.length) onAnchor(shown.anchor);
    }
  });

  useLayoutEffect(() => {
    const canvas = canvasRef.current as TextCanvas | null;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, canvasWidth, height, scale);
    if (!ctx) return;
    const drawing = { rows: shown.rows, height, charWidth, gutter, textX, index, selection };
    // Device pixels to a CSS pixel, across and down
    const drawn = drawTextRows(ctx, drawing, canvas.width / canvasWidth, canvas.height / height);
    // The selection is the pointer's mark, not the sheet's
    const exported = { ...drawing, selection: null };
    registerCanvasExport(canvas, svg => drawTextRows(svg, exported, 1, 1), { textRuns: true });
    canvas.bmRows = drawn;
    canvas.bmAnchor = shown.anchor;
    canvas.bmTextX = textX;
    canvas.bmSelection = selection;
    // `version` and the layouts' function stand for the blocks' content
  }, [
    canvasWidth,
    height,
    scale,
    mode,
    charWidth,
    gutter,
    shown,
    selection,
    index,
    version,
    textX,
  ]);

  // The wheel scrolls rows, here and never the canvas's zoom (a native listener, not passive)
  const latest = useRef({ onScroll, count });
  latest.current = { onScroll, count };
  const wheelRest = useRef(0);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return onOwnWheel(root, e => {
      e.preventDefault();
      e.stopPropagation();
      const l = latest.current;
      const px =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? e.deltaY * ROW_HEIGHT
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? e.deltaY * l.count * ROW_HEIGHT
            : e.deltaY;
      wheelRest.current += px / ROW_HEIGHT;
      const step = Math.trunc(wheelRest.current);
      if (!step) return;
      wheelRest.current -= step;
      l.onScroll(step);
    });
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && letterOf(e) === 'c') {
      e.preventDefault();
      e.stopPropagation();
      onCopy();
      return;
    }
    if (mod && letterOf(e) === 'a') {
      e.preventDefault();
      e.stopPropagation();
      onSelectAll();
      return;
    }
    const by: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: count - 1,
      PageUp: -(count - 1),
    };
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      onOffset(e.key === 'Home' ? 0 : Number.POSITIVE_INFINITY);
      return;
    }
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onScroll(d);
  };

  // The byte offset under a point: the nearest character boundary of the row there
  const offsetAt = useCallback(
    (clientX: number, clientY: number): number | null => {
      const canvas = canvasRef.current;
      if (!canvas || !shown.rows.length) return null;
      const rect = canvas.getBoundingClientRect();
      const sx = rect.width / canvasWidth || 1;
      const x = (clientX - rect.left) / sx;
      const y = (clientY - rect.top) / sx;
      const i = Math.max(
        0,
        Math.min(shown.rows.length - 1, Math.floor((y - PAD_TOP) / ROW_HEIGHT))
      );
      return offsetAtColumn(shown.rows[i].row, (x - textX) / charWidth);
    },
    [shown, canvasWidth, textX, charWidth]
  );

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const win = ownerWindowOf(e.currentTarget);
    if (e.button !== 0) return;
    rootRef.current?.focus();
    const at = offsetAt(e.clientX, e.clientY);
    if (at === null) return;
    const from = e.shiftKey && selection ? selection.from : at;
    onSelection({ from, to: at });
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const to = offsetAt(ev.clientX, ev.clientY);
      if (to !== null) onSelection({ from, to });
    };
    const end = () => {
      win.removeEventListener('mousemove', move);
      win.removeEventListener('mouseup', end);
      win.removeEventListener('blur', end);
    };
    win.addEventListener('mousemove', move);
    win.addEventListener('mouseup', end);
    win.addEventListener('blur', end);
  };

  // The scrollbar: the first row's offset in the value, and how much of it the rows span
  const track = height;
  const first = shown.rows[0]?.row.start ?? 0;
  const last = shown.rows[shown.rows.length - 1]?.row.end ?? first;
  const span = Math.max(1, last - first);
  const scrollable = extent > span;
  const thumb = thumbOf({ firstRow: first, rows: span }, Math.max(extent, span), track);
  const offsetForTop = (top: number) => {
    const free = track - thumb.height;
    if (free <= 0) return 0;
    return Math.round((Math.max(0, Math.min(free, top)) / free) * Math.max(0, extent - span));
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
      onOffset(offsetForTop(startTop + (ev.clientY - startY) / zoom));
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
    const y = ((e.clientY - rect.top) / rect.height) * track;
    onOffset(offsetForTop(y - thumb.height / 2));
  };

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={{ width, height, backgroundColor: COLORS.view }}
      tabIndex={0}
      onKeyDown={onKeyDown}
      // A press in the view is the view's: it doesn't start a pan of the canvas
      onMouseDown={e => e.stopPropagation()}
    >
      <canvas
        data-node-control
        ref={canvasRef}
        data-bm-text-canvas
        className={styles.canvas}
        style={{ cursor: 'text' }}
        onMouseDown={onMouseDown}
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

export const TextView = memo(TextViewComponent);
