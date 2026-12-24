import { memo, useEffect, useLayoutEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from '@i18n';
import { BitIntResolution } from '@shared/domain/blocks';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { ownerWindowOf } from '@ui/owner-window';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import styles from './compact-bits.module.scss';

export interface CompactBitsLayout {
  rows: number;
  bitsPerRow: number;
  dotSize: number;
  spacing: number;
  padding: number;
  rowHeight: number;
  rowSpacing: number;
}

export interface CompactBitsColors {
  fillColor: string;
  emptyColor: string;
}

export function computeCompactBitsLayout(
  bits: BitIntResolution,
  containerWidth: number
): CompactBitsLayout {
  const bitsPerRow = bits > 32 ? 32 : bits;
  const rows = Math.ceil(bits / bitsPerRow);
  const padding = 2;
  const spacing = 2;
  const availableWidth = containerWidth - padding * 2;
  const totalGaps = bitsPerRow - 1;
  // In a box too narrow for the gaps alone there'd be nothing left for a dot
  const dotSize = Math.max(Math.min((availableWidth - totalGaps * spacing) / bitsPerRow, 10), 0.5);
  const rowHeight = dotSize;
  const rowSpacing = 4;
  return { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing };
}

export function getCompactBitsCanvasSize(layout: CompactBitsLayout): {
  width: number;
  height: number;
} {
  const { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;
  return {
    width: padding * 2 + bitsPerRow * dotSize + (bitsPerRow - 1) * spacing,
    height: padding * 2 + rows * rowHeight + (rows - 1) * rowSpacing,
  };
}

/** Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. */
export function drawCompactBits(
  ctx: DrawingContext,
  bits: BitIntResolution,
  intValue: bigint,
  layout: CompactBitsLayout,
  colors: CompactBitsColors,
  hoveredBitIndex: number | null
): void {
  const { bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;
  const { fillColor, emptyColor } = colors;

  for (let i = 0; i < bits; i++) {
    const bitIndex = bits - i - 1;
    const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;
    const isHovered = bitIndex === hoveredBitIndex;

    const row = Math.floor(i / bitsPerRow);
    const col = i % bitsPerRow;

    const x = padding + col * (dotSize + spacing);
    const y = padding + row * (rowHeight + rowSpacing);

    ctx.beginPath();
    ctx.arc(x + dotSize / 2, y + dotSize / 2, dotSize / 2, 0, Math.PI * 2);

    if (isSet) {
      ctx.fillStyle = fillColor;
      ctx.fill();
    } else {
      ctx.strokeStyle = emptyColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (isHovered) {
      ctx.beginPath();
      ctx.arc(x + dotSize / 2, y + dotSize / 2, dotSize / 2 + 1, 0, Math.PI * 2);
      ctx.strokeStyle = fillColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

// --- React Component ---

interface CompactBitsProps {
  bits: BitIntResolution;
  intValue: bigint;
  onBitToggle?: (bitIndex: number) => void;
  onBitHover?: (bitIndex: number | null) => void;
}

function CompactBitsComponent({ bits, intValue, onBitToggle, onBitHover }: CompactBitsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredBitIndex, setHoveredBitIndex] = useState<number | null>(null);
  const layoutRef = useRef<CompactBitsLayout | null>(null);
  const canvasScale = useCanvasScale();
  const { t } = useTranslation();

  const computeLayout = useCallback(() => {
    const containerWidth = containerRef.current?.clientWidth || 90;
    return computeCompactBitsLayout(bits, containerWidth);
  }, [bits]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const layout = computeLayout();
    layoutRef.current = layout;

    const { width: canvasWidth, height: canvasHeight } = getCompactBitsCanvasSize(layout);
    const ctx = prepareCanvas(canvas, canvasWidth, canvasHeight, canvasScale);
    if (!ctx) return;

    const win = ownerWindowOf(canvas);
    const rootStyles = win.getComputedStyle(win.document.documentElement);
    const colors: CompactBitsColors = {
      fillColor: rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c',
      emptyColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
    };

    drawCompactBits(ctx, bits, intValue, layout, colors, hoveredBitIndex);
    registerCanvasExport(canvas, svg => drawCompactBits(svg, bits, intValue, layout, colors, null));
  }, [computeLayout, bits, intValue, hoveredBitIndex, canvasScale]);

  // Before the paint and before a canvas node is measured: until it's drawn, the canvas has the
  // browser's own size (300 × 150), and a new node would be placed by that
  useLayoutEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    let frame: number | null = null;
    const handleResize = () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(redraw);
    };

    const win = ownerWindowOf(containerRef.current);
    win.addEventListener('resize', handleResize);
    let ro: ResizeObserver | undefined;

    if (containerRef.current && 'ResizeObserver' in win) {
      ro = new win.ResizeObserver(handleResize);
      ro.observe(containerRef.current);
    }

    return () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      win.removeEventListener('resize', handleResize);
      if (ro) {
        ro.disconnect();
      }
    };
  }, [redraw]);

  const getBitIndexFromPoint = useCallback(
    (x: number, y: number, canvasWidth: number): number | null => {
      const layout = computeCompactBitsLayout(bits, canvasWidth);
      const { bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;
      const rows = layout.rows;

      const rowIndex = Math.floor((y - padding) / (rowHeight + rowSpacing));
      if (rowIndex < 0 || rowIndex >= rows) return null;

      const colIndex = Math.floor((x - padding) / (dotSize + spacing));
      if (colIndex < 0 || colIndex >= bitsPerRow) return null;

      const i = rowIndex * bitsPerRow + colIndex;
      if (i >= bits) return null;

      return bits - i - 1;
    },
    [bits]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;
      const scale = rect.width / canvasWidth;

      const x = (e.clientX - rect.left) / scale;
      const y = (e.clientY - rect.top) / scale;

      const bitIndex = getBitIndexFromPoint(x, y, canvasWidth);
      setHoveredBitIndex(bitIndex);

      if (onBitHover) {
        onBitHover(bitIndex);
      }
    },
    [onBitHover, getBitIndexFromPoint]
  );

  const handlePointerLeave = useCallback(() => {
    setHoveredBitIndex(null);
    if (onBitHover) {
      onBitHover(null);
    }
  }, [onBitHover]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.stopPropagation();
      e.preventDefault();

      if (e.button !== 0) return;
      if (!onBitToggle) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;
      const scale = rect.width / canvasWidth;

      const x = (e.clientX - rect.left) / scale;
      const y = (e.clientY - rect.top) / scale;

      const bitIndex = getBitIndexFromPoint(x, y, canvasWidth);
      if (bitIndex !== null) {
        onBitToggle(bitIndex);
      }
    },
    [onBitToggle, getBitIndexFromPoint]
  );

  return (
    <div ref={containerRef} className={styles.container}>
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        aria-label={t('controls.compactBitsLabel', { bits })}
        role="application"
      />
    </div>
  );
}

export const CompactBits = memo(CompactBitsComponent);
