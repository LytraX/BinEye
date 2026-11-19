/**
 * The hex view (UI.md, "The hex monitor"): offsets, 16 bytes in two groups of 8, and their text,
 * drawn on one canvas in the bits sheet's manner (a canvas at the displayed resolution through
 * `prepareCanvas` and `useCanvasScale`, the theme's colours, no DOM per byte). Only the visible
 * rows are drawn, from the windows the monitor holds; a byte whose window hasn't come yet is a dim
 * `··`. The scrollbar is the bits sheet's minimap thumb: a drag or a click on the track moves the
 * view, the wheel scrolls rows (never the canvas's zoom), and the keys move by rows and pages.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { themeColor } from '@shared/theme/theme';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { asciiOf, hexOffset, offsetDigits } from '../ui/format';
import {
  clampFirstRow,
  ROW_BYTES,
  rowCount,
  rowForThumb,
  thumbOf,
  WINDOW_BYTES,
} from './hex-windows';
import type { HexWindows } from './use-hex-windows';
import styles from './hex-view.module.scss';

/** A row's height and the column header's, in CSS px */
export const ROW_HEIGHT = 17;
export const HEADER_HEIGHT = 20;
export const SCROLLBAR_WIDTH = 10;
const FONT = '12px ui-monospace, "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace';
const PAD_X = 10;

const COLORS = {
  offset: themeColor('tools.bitsmixer.hex.offset'),
  byte: themeColor('tools.bitsmixer.hex.byte'),
  zero: themeColor('tools.bitsmixer.hex.zero'),
  ascii: themeColor('tools.bitsmixer.hex.ascii'),
  pending: themeColor('tools.bitsmixer.hex.pending'),
  rule: themeColor('tools.bitsmixer.hex.rule'),
  // The view's own ground, darker than the node's: a screen the bytes are shown on
  view: themeColor('tools.bitsmixer.hex.view'),
  hover: 'rgba(245, 158, 11, 0.22)',
  hoverText: '#fbbf24',
};

/** A row as drawn: its offset and its bytes as hex (`??` for a byte not here yet) */
export interface DrawnRow {
  offset: number;
  hex: string;
}

/** The canvas keeps the rows it drew last, for the e2e checks (`bmRows`) */
type HexCanvas = HTMLCanvasElement & { bmRows?: DrawnRow[] };

/** How many rows fit in a view of this height */
export function rowsFor(height: number): number {
  return Math.max(1, Math.floor((height - HEADER_HEIGHT) / ROW_HEIGHT));
}

interface HexViewProps {
  width: number;
  height: number;
  firstRow: number;
  /** The value's extent: its size, or what's known of it */
  bytes: number;
  windows: HexWindows;
  onFirstRow: (row: number) => void;
  /** The offset under the pointer (null when it leaves) */
  onHover?: (offset: number | null) => void;
}

/** Column positions in characters (the font is monospace) */
function layout(digits: number) {
  const hex = digits + 2;
  const ascii = hex + 16 * 3 + 2;
  return { hex, ascii, chars: ascii + 16 };
}

function HexViewComponent({
  width,
  height,
  firstRow,
  bytes,
  windows,
  onFirstRow,
  onHover,
}: HexViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale();
  const [hover, setHover] = useState<number | null>(null);
  const rows = rowsFor(height);
  const totalRows = rowCount(bytes);
  const digits = offsetDigits(bytes);
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const charWidth = useRef(7.2);

  // Draw: every change of the view, the windows (version), the size and the scale
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, canvasWidth, height, scale);
    if (!ctx) return;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    const cw = ctx.measureText('0').width;
    charWidth.current = cw;
    const cols = layout(digits);
    const xHex = (i: number) => PAD_X + (cols.hex + i * 3 + (i >= 8 ? 1 : 0)) * cw;
    const xAscii = (i: number) => PAD_X + cols.ascii * cw + i * cw;

    // The column header: byte numbers over the hex, the rule under it
    ctx.fillStyle = COLORS.offset;
    for (let i = 0; i < 16; i++)
      ctx.fillText(i.toString(16).padStart(2, '0'), xHex(i), HEADER_HEIGHT / 2);
    ctx.fillStyle = COLORS.rule;
    ctx.fillRect(PAD_X, HEADER_HEIGHT - 1, canvasWidth - PAD_X * 2, 1);
    // The rule between the hex and the text
    ctx.fillRect(PAD_X + (cols.ascii - 1) * cw, HEADER_HEIGHT, 1, height - HEADER_HEIGHT);

    // What was drawn, row by row (`??` for a byte not here yet): read by the e2e checks
    const drawn: DrawnRow[] = [];
    for (let r = 0; r < rows; r++) {
      const row = firstRow + r;
      if (row >= totalRows) break;
      const y = HEADER_HEIGHT + r * ROW_HEIGHT + ROW_HEIGHT / 2;
      const start = row * ROW_BYTES;
      ctx.fillStyle = COLORS.offset;
      ctx.fillText(hexOffset(start, digits), PAD_X, y);
      const w = windows.window(Math.floor(start / WINDOW_BYTES));
      const base = start % WINDOW_BYTES;
      let rowHex = '';
      for (let i = 0; i < 16; i++) {
        const offset = start + i;
        if (offset >= bytes) break;
        const hovered = hover === offset;
        if (hovered) {
          ctx.fillStyle = COLORS.hover;
          ctx.fillRect(xHex(i) - cw * 0.3, y - ROW_HEIGHT / 2 + 1, cw * 2.6, ROW_HEIGHT - 2);
          ctx.fillRect(xAscii(i), y - ROW_HEIGHT / 2 + 1, cw, ROW_HEIGHT - 2);
        }
        if (!w || base + i >= w.byteLength) {
          ctx.fillStyle = COLORS.pending;
          ctx.fillText('··', xHex(i), y);
          rowHex += '??';
          continue;
        }
        const b = w[base + i];
        ctx.fillStyle = hovered ? COLORS.hoverText : b === 0 ? COLORS.zero : COLORS.byte;
        ctx.fillText(b.toString(16).padStart(2, '0'), xHex(i), y);
        ctx.fillStyle = hovered ? COLORS.hoverText : COLORS.ascii;
        ctx.fillText(asciiOf(b), xAscii(i), y);
        rowHex += b.toString(16).padStart(2, '0');
      }
      drawn.push({ offset: start, hex: rowHex });
    }
    (canvas as HexCanvas).bmRows = drawn;
  }, [
    canvasWidth,
    height,
    scale,
    firstRow,
    rows,
    totalRows,
    bytes,
    digits,
    windows,
    windows.version,
    hover,
  ]);

  // The wheel scrolls rows, here and never the canvas's zoom (a native listener, not passive)
  const latest = useRef({ firstRow, rows, totalRows, onFirstRow });
  latest.current = { firstRow, rows, totalRows, onFirstRow };
  const wheelRest = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const l = latest.current;
      const px =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? e.deltaY * ROW_HEIGHT
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? e.deltaY * l.rows * ROW_HEIGHT
            : e.deltaY;
      wheelRest.current += px / ROW_HEIGHT;
      const step = Math.trunc(wheelRest.current);
      if (!step) return;
      wheelRest.current -= step;
      const next = clampFirstRow(l.firstRow + step, l.rows, l.totalRows);
      if (next !== l.firstRow) l.onFirstRow(next);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const by: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: rows - 1,
      PageUp: -(rows - 1),
      Home: -Infinity,
      End: Infinity,
    };
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const target = d === -Infinity ? 0 : d === Infinity ? totalRows : firstRow + d;
    onFirstRow(clampFirstRow(target, rows, totalRows));
  };

  // The byte under the pointer
  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = rect.width / canvasWidth;
    const x = (e.clientX - rect.left) / sx;
    const y = (e.clientY - rect.top) / sx;
    const cw = charWidth.current;
    const cols = layout(digits);
    const r = Math.floor((y - HEADER_HEIGHT) / ROW_HEIGHT);
    let col = -1;
    const cx = (x - PAD_X) / cw;
    if (cx >= cols.hex && cx < cols.ascii - 2) {
      const rel = cx - cols.hex;
      const i = rel >= 8 * 3 + 1 ? Math.floor((rel - 1) / 3) : Math.floor(rel / 3);
      col = i >= 0 && i < 16 ? i : -1;
    } else if (cx >= cols.ascii && cx < cols.ascii + 16) {
      col = Math.floor(cx - cols.ascii);
    }
    const offset = r >= 0 && r < rows && col >= 0 ? (firstRow + r) * ROW_BYTES + col : null;
    const shown = offset !== null && offset < bytes ? offset : null;
    if (shown !== hover) {
      setHover(shown);
      onHover?.(shown);
    }
  };

  // The scrollbar
  const track = height;
  const thumb = thumbOf({ firstRow, rows }, totalRows, track);
  const scrollable = totalRows > rows;
  const onThumbDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startTop = thumb.top;
    const zoom = (trackRef.current?.getBoundingClientRect().height ?? track) / track;
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const top = startTop + (ev.clientY - startY) / zoom;
      onFirstRow(rowForThumb(top, { firstRow, rows }, totalRows, track));
    };
    const end = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };
  const onTrackDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const y = ((e.clientY - rect.top) / rect.height) * track;
    onFirstRow(rowForThumb(y - thumb.height / 2, { firstRow, rows }, totalRows, track));
  };

  const leave = useCallback(() => {
    setHover(null);
    onHover?.(null);
  }, [onHover]);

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
        ref={canvasRef}
        data-bm-hex-canvas
        className={styles.canvas}
        onMouseMove={onMouseMove}
        onMouseLeave={leave}
      />
      <div
        ref={trackRef}
        className={styles.track}
        style={{ width: SCROLLBAR_WIDTH, visibility: scrollable ? 'visible' : 'hidden' }}
        onMouseDown={onTrackDown}
      >
        <div
          className={styles.thumb}
          style={{ top: thumb.top, height: thumb.height }}
          onMouseDown={onThumbDown}
        />
      </div>
    </div>
  );
}

export const HexView = memo(HexViewComponent);
