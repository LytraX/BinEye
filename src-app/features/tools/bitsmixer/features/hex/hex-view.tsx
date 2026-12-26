/**
 * The hex view (UI.md, "The hex monitor"): offsets, 16 bytes in two groups of 8 (or 8 bytes, when
 * 16 don't fit its width: `fitHexLayout`, the monitor's choice), and their text,
 * drawn on one canvas in the bits sheet's manner (a canvas at the displayed resolution through
 * `prepareCanvas` and `useCanvasScale`, the theme's colours, no DOM per byte). Only the visible
 * rows are drawn, from the windows the monitor holds; a byte whose window hasn't come yet is a dim
 * `··`. The scrollbar is the bits sheet's minimap thumb: a drag or a click on the track moves the
 * view, the wheel scrolls rows (never the canvas's zoom), and the keys move by rows and pages.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { useThemeMode } from '@ui/theme-mode';
import { offsetDigits } from '@shared/tools/bitsmixer/byte-text';
import {
  clampFirstRow,
  ROW_BYTES,
  rowCount,
  rowForThumb,
  thumbOf,
  WINDOW_BYTES,
} from './hex-windows';
import {
  drawHexRows,
  HEADER_HEIGHT,
  HEX_COLORS as COLORS,
  HEX_FONT as FONT,
  hexHitTest,
  type DrawnRow,
  type HexRowsSpec,
} from './hex-render';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import { hexLayout } from '@shared/tools/bitsmixer/hex-layout';
import type { HexWindows } from './use-hex-windows';
import styles from './hex-view.module.scss';
import { coverForDrag } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';
import { onOwnWheel } from '@ui/own-wheel';

export const SCROLLBAR_WIDTH = 10;

/** The canvas keeps the rows it drew last, for the e2e checks (`bmRows`) */
type HexCanvas = HTMLCanvasElement & {
  bmRows?: DrawnRow[];
  bmHighlight?: { start: number; end: number } | null;
  bmHover?: number | null;
};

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
  /** Bytes a row: 16, or 8 when 16 don't fit (the monitor's `fitHexLayout`) */
  rowBytes?: number;
  windows: HexWindows;
  onFirstRow: (row: number) => void;
  /** The offset under the pointer (null when it leaves) */
  onHover?: (offset: number | null) => void;
  /** Bytes marked for a Tree monitor's selected row: [start, end) */
  highlight?: { start: number; end: number } | null;
  onSelect?: (range: { start: number; end: number } | null) => void;
  /** A byte clicked (a Tree monitor selects the row that holds it) */
  onPick?: (offset: number) => void;
}

function HexViewComponent({
  width,
  height,
  firstRow,
  bytes,
  rowBytes = ROW_BYTES,
  windows,
  onFirstRow,
  onHover,
  highlight,
  onSelect,
  onPick,
}: HexViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale();
  const mode = useThemeMode();
  const [hover, setHover] = useState<number | null>(null);
  const rows = rowsFor(height);
  const totalRows = rowCount(bytes, rowBytes);
  const digits = offsetDigits(bytes);
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const charWidth = useRef(7.2);
  const drag = useRef<{ pointer: number; offset: number; moved: boolean } | null>(null);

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
    const spec: HexRowsSpec = {
      width: canvasWidth,
      height,
      top: HEADER_HEIGHT,
      header: true,
      firstRow,
      rows,
      bytes,
      digits,
      layout: hexLayout(digits, rowBytes),
      byteAt: offset => {
        const w = windows.shownWindow(Math.floor(offset / WINDOW_BYTES));
        const i = offset % WINDOW_BYTES;
        return w && i < w.byteLength ? w[i] : undefined;
      },
      selection: highlight ? { start: highlight.start, end: highlight.end, column: 'hex' } : null,
    };
    const drawn = drawHexRows(ctx, { ...spec, hover }, cw);
    registerCanvasExport(canvas, svg => drawHexRows(svg, spec, cw), { textRuns: true });
    (canvas as HexCanvas).bmRows = drawn;
    (canvas as HexCanvas).bmHighlight = highlight ?? null;
  }, [
    canvasWidth,
    height,
    scale,
    mode,
    firstRow,
    rows,
    totalRows,
    bytes,
    rowBytes,
    digits,
    windows,
    windows.version,
    hover,
    highlight,
  ]);

  // The wheel scrolls rows, here and never the canvas's zoom (a native listener, not passive)
  const latest = useRef({ firstRow, rows, totalRows, onFirstRow });
  latest.current = { firstRow, rows, totalRows, onFirstRow };
  const wheelRest = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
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
            ? e.deltaY * l.rows * ROW_HEIGHT
            : e.deltaY;
      wheelRest.current += px / ROW_HEIGHT;
      const step = Math.trunc(wheelRest.current);
      if (!step) return;
      wheelRest.current -= step;
      const next = clampFirstRow(l.firstRow + step, l.rows, l.totalRows);
      if (next !== l.firstRow) l.onFirstRow(next);
    });
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && onSelect) {
      onSelect(null);
      e.stopPropagation();
      return;
    }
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

  const hitAt = (e: React.PointerEvent<HTMLCanvasElement>, nearest = false) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = rect.width / canvasWidth;
    const x = (e.clientX - rect.left) / sx;
    const y = (e.clientY - rect.top) / sx;
    return hexHitTest(
      x,
      y,
      { top: HEADER_HEIGHT, firstRow, rows, layout: hexLayout(digits, rowBytes), bytes },
      charWidth.current,
      nearest
    );
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const shown = hitAt(e)?.offset ?? null;
    (e.currentTarget as HexCanvas).bmHover = shown;
    if (shown !== hover) {
      setHover(shown);
      onHover?.(shown);
    }
    const start = drag.current;
    if (start?.pointer !== e.pointerId) return;
    const hit = hitAt(e, true);
    if (!hit) return;
    const end = Math.min(hit.offset, bytes - 1);
    if (end === start.offset && !start.moved) return;
    start.moved = true;
    onSelect?.({ start: Math.min(start.offset, end), end: Math.max(start.offset, end) + 1 });
  };

  // The scrollbar
  const track = height;
  const thumb = thumbOf({ firstRow, rows }, totalRows, track);
  const scrollable = totalRows > rows;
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
      const top = startTop + (ev.clientY - startY) / zoom;
      onFirstRow(rowForThumb(top, { firstRow, rows }, totalRows, track));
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
        data-node-control
        ref={canvasRef}
        data-bm-hex-canvas
        className={styles.canvas}
        onPointerMove={onPointerMove}
        onPointerLeave={leave}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return;
          const hit = hitAt(e);
          if (!hit) return;
          drag.current = { pointer: e.pointerId, offset: hit.offset, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={e => {
          const start = drag.current;
          if (start?.pointer !== e.pointerId) return;
          drag.current = null;
          if (start.moved) return;
          onSelect?.(null);
          onPick?.(start.offset);
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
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

export const HexView = memo(HexViewComponent);
