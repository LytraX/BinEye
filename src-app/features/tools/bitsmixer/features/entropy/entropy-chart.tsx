/**
 * The Entropy view's graph (UI.md, "The Entropy view"), drawn on a canvas in the theme's
 * colours (`tools.bitsmixer.entropy`), not by a chart library:
 * - **Entropy:** one bar per block, 0 to 8 bits per byte, the blocks across the plot in order (the
 *   value's own count when its size is known, so a value still being read fills from the left).
 *   Blocks narrower than a pixel are drawn by each column's least (solid) and greatest (lighter)
 *   entropy, so a spike isn't lost. Grid lines at 2, 4, 6 and 8.
 * - **Frequency:** 256 bars, byte 0x00 to 0xFF, each its count against the largest.
 * The pointer's column is shaded; a click on a block selects it (outlined), and the node marks its
 * bytes in the sheet's highlight.
 */
import React, { memo, useLayoutEffect, useRef, useState } from 'react';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { themeCssColor } from '@shared/theme/theme';
import { drawnColor, useThemeMode } from '@ui/theme-mode';
import type { EntropyMode } from '@shared/tools/bitsmixer/projection/sheet';
import { blockAt, columnsOf } from '@shared/tools/bitsmixer/entropy/entropy-model';

/** The plot's margins: the axis labels' room */
export const PLOT = { left: 26, right: 8, top: 8, bottom: 18 };
const FONT = '10px ui-sans-serif, system-ui, sans-serif';

export type EntropyPalette = Record<
  'axis' | 'grid' | 'bar' | 'barRange' | 'selected' | 'hover',
  string
>;

export interface EntropyChartProps {
  width: number;
  height: number;
  mode: EntropyMode;
  /** Entropy: the blocks read, and how many there are across (the value's, or the ones read) */
  values: ArrayLike<number>;
  count: number;
  total: number;
  /** Frequency: the 256 counts */
  counts: readonly number[] | null;
  /**
   * Bars a pixel or two wide are one shape. As bars of their own, each that rounding makes wider ends
   * in a gap, and where a pixel here isn't one of the screen's a seam shows between any two; in a
   * histogram both look like a value that isn't there
   */
  touching?: boolean;
  /** The selected block (Entropy) */
  selected: number | null;
  /** Changes with every read */
  version: number;
  /** The pointer over a block (Entropy) or a byte value (Frequency), or off the plot */
  onHover: (at: { x: number; index: number } | null) => void;
  /** A click on a block or a byte value */
  onPick: (index: number) => void;
  /** The axis' end label (the value's size), and its start's */
  axisEnd: string;
}

export function drawEntropyChart(
  ctx: DrawingContext,
  {
    width,
    height,
    mode,
    values,
    count,
    total,
    counts,
    touching = false,
    selected,
    axisEnd,
  }: Omit<EntropyChartProps, 'version' | 'onHover' | 'onPick'>,
  hoverX: number | null,
  /** A fixed set of colours, for a drawing that doesn't follow the app's theme (an export) */
  palette?: EntropyPalette
) {
  const plotW = Math.max(1, width - PLOT.left - PLOT.right);
  const plotH = Math.max(1, height - PLOT.top - PLOT.bottom);
  const color = (k: keyof EntropyPalette) =>
    palette?.[k] ?? drawnColor(themeCssColor(`tools.bitsmixer.entropy.${k}`));
  const x0 = PLOT.left;
  const y0 = PLOT.top;
  ctx.font = FONT;
  ctx.textBaseline = 'middle';
  // Grid and the y axis' labels
  ctx.fillStyle = color('axis');
  ctx.strokeStyle = color('grid');
  ctx.lineWidth = 1;
  const ticks = mode === 'entropy' ? [0, 2, 4, 6, 8] : [0, 0.5, 1];
  for (const t of ticks) {
    const y = Math.round(y0 + plotH - (t / (mode === 'entropy' ? 8 : 1)) * plotH) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x0 + plotW, y);
    ctx.stroke();
    if (mode === 'entropy' && t % 4 === 0) {
      ctx.textAlign = 'right';
      ctx.fillText(String(t), x0 - 5, y);
    }
  }
  // The x axis' labels
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const yLabel = height - 5;
  ctx.fillText(mode === 'entropy' ? '0x0' : '00', x0, yLabel);
  ctx.textAlign = 'right';
  ctx.fillText(mode === 'entropy' ? axisEnd : 'FF', x0 + plotW, yLabel);

  if (mode === 'entropy') {
    const cols = columnsOf(values, count, total, plotW);
    const yOf = (bits: number) => y0 + plotH - (bits / 8) * plotH;
    // All of one colour, then all of the other: an export joins touching bars drawn in a row, and
    // shows no seams between them
    ctx.fillStyle = color('barRange');
    for (let x = 0; x < cols.min.length; x++) {
      const [top, bottom] = [yOf(cols.max[x]), yOf(cols.min[x])];
      if (cols.max[x] > cols.min[x]) ctx.fillRect(x0 + x, top, 1, bottom - top);
    }
    ctx.fillStyle = color('bar');
    for (let x = 0; x < cols.min.length; x++) {
      const top = yOf(cols.min[x]);
      if (!Number.isNaN(cols.max[x])) ctx.fillRect(x0 + x, top, 1, y0 + plotH - top);
    }
    if (selected !== null && total > 0) {
      const a = Math.floor((selected * plotW) / total);
      const b = Math.max(a + 1, Math.floor(((selected + 1) * plotW) / total));
      ctx.strokeStyle = color('selected');
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x0 + a + 0.75, y0 + 0.75, b - a - 1.5 > 0 ? b - a - 1.5 : 0.5, plotH - 1.5);
    }
  } else if (counts) {
    let most = 0;
    for (const c of counts) most = Math.max(most, c);
    ctx.fillStyle = color('bar');
    const isOneShape = touching && plotW < 3 * 256;
    const base = y0 + plotH;
    if (isOneShape) {
      ctx.beginPath();
      ctx.moveTo(x0, base);
    }
    for (let b = 0; most && b < 256; b++) {
      if (!counts[b] && !isOneShape) continue;
      const a = Math.floor((b * plotW) / 256);
      const e = Math.floor(((b + 1) * plotW) / 256);
      const h = counts[b] ? Math.max(1, (counts[b] / most) * plotH) : 0;
      if (isOneShape) {
        ctx.lineTo(x0 + a, base - h);
        ctx.lineTo(x0 + e, base - h);
      } else {
        ctx.fillRect(x0 + a, base - h, Math.max(1, e - a - (e - a > 2 ? 1 : 0)), h);
      }
    }
    if (isOneShape) {
      ctx.lineTo(x0 + plotW, base);
      ctx.fill();
    }
  }
  // The pointer's column
  if (hoverX !== null) {
    ctx.fillStyle = color('hover');
    if (mode === 'entropy') {
      const k = blockAt(hoverX, plotW, total);
      const a = Math.floor((k * plotW) / Math.max(total, 1));
      const b = Math.max(a + 1, Math.floor(((k + 1) * plotW) / Math.max(total, 1)));
      ctx.fillRect(x0 + a, y0, b - a, plotH);
    } else {
      const v = Math.min(255, Math.floor((hoverX * 256) / plotW));
      const a = Math.floor((v * plotW) / 256);
      const e = Math.floor(((v + 1) * plotW) / 256);
      ctx.fillRect(x0 + a, y0, Math.max(1, e - a), plotH);
    }
  }
}

function EntropyChartComponent({
  width,
  height,
  mode,
  values,
  count,
  total,
  counts,
  touching,
  selected,
  version,
  onHover,
  onPick,
  axisEnd,
}: EntropyChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scale = useCanvasScale();
  const shownMode = useThemeMode();
  const [hoverX, setHoverX] = useState<number | null>(null);
  const plotW = Math.max(1, width - PLOT.left - PLOT.right);
  const plotH = Math.max(1, height - PLOT.top - PLOT.bottom);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, width, height, scale);
    if (!ctx) return;
    const chart = {
      width,
      height,
      mode,
      values,
      count,
      total,
      counts,
      touching,
      selected,
      axisEnd,
    };
    drawEntropyChart(ctx, chart, hoverX);
    registerCanvasExport(canvas, svg => drawEntropyChart(svg, chart, null));
  }, [
    width,
    height,
    scale,
    shownMode,
    mode,
    values,
    count,
    total,
    counts,
    touching,
    selected,
    version,
    hoverX,
    axisEnd,
  ]);

  const indexAt = (x: number) =>
    mode === 'entropy'
      ? blockAt(x, plotW, total)
      : Math.min(255, Math.max(0, Math.floor((x * 256) / plotW)));

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const zoom = r.width / width || 1;
    const x = (e.clientX - r.left) / zoom - PLOT.left;
    const y = (e.clientY - r.top) / zoom - PLOT.top;
    if (x < 0 || x >= plotW || y < 0 || y > plotH) {
      if (hoverX !== null) {
        setHoverX(null);
        onHover(null);
      }
      return;
    }
    setHoverX(x);
    onHover({ x, index: indexAt(x) });
  };

  return (
    <canvas
      data-node-control
      ref={canvasRef}
      data-bm-entropy-chart={mode}
      style={{ display: 'block', cursor: mode === 'entropy' ? 'pointer' : 'default' }}
      onMouseMove={onMove}
      onMouseLeave={() => {
        setHoverX(null);
        onHover(null);
      }}
      onMouseDown={e => e.stopPropagation()}
      onClick={e => {
        const r = e.currentTarget.getBoundingClientRect();
        const zoom = r.width / width || 1;
        const x = (e.clientX - r.left) / zoom - PLOT.left;
        const y = (e.clientY - r.top) / zoom - PLOT.top;
        if (x < 0 || x >= plotW || y < 0 || y > plotH) return;
        onPick(indexAt(x));
      }}
    />
  );
}

export const EntropyChart = memo(EntropyChartComponent);
