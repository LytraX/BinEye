import { memo, useEffect, useLayoutEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from '@i18n';
import { BitIntResolution } from '@shared/domain/blocks';
import { themeCssColor } from '@shared/theme/theme';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { useDrawnColors } from '@ui/theme-mode';
import { ownerWindowOf } from '@ui/owner-window';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import styles from './bits-mapper.module.scss';

export interface BitsMapperLayout {
  rows: number;
  bitsPerRow: number;
  dotSize: number;
  spacing: number;
  padding: number;
  rowHeight: number;
  rowSpacing: number;
}

export interface BitsMapperColors {
  fillColor: string;
  emptyColor: string;
  fontColor: string;
  /** The number on a set bit */
  setTextColor: string;
}

const COLORS: BitsMapperColors = {
  fillColor: themeCssColor('app.bits.set'),
  emptyColor: themeCssColor('app.bits.unsetLine'),
  fontColor: themeCssColor('app.bits.text'),
  setTextColor: themeCssColor('app.bits.setText'),
};

const PADDING = 8;
const SPACING = 3;

/** 1,024 bits at 8 a row, at three device pixels a CSS pixel */
const FITTED_BACKING_SIZE = 16384;

/** The most of 32, 16 and 8 bits a row that fit the width, their numbers readable */
function bitsPerRowIn(bits: BitIntResolution, containerWidth: number): number {
  const dotSize = bits >= 100 ? 24 : 18;
  const fits = (n: number) => PADDING * 2 + n * dotSize + (n - 1) * SPACING <= containerWidth;
  return Math.min(bits, [32, 16].find(fits) ?? 8);
}

/** `fit`: as many bits a row as fit the container, in place of 16 at most */
export function computeBitsMapperLayout(
  bits: BitIntResolution,
  containerWidth: number,
  fit = false
): BitsMapperLayout {
  const bitsPerRow = fit ? bitsPerRowIn(bits, containerWidth) : bits > 16 ? 16 : bits;
  const rows = Math.ceil(bits / bitsPerRow);
  const padding = PADDING;
  const spacing = SPACING;
  const availableWidth = containerWidth - padding * 2;
  const totalGaps = bitsPerRow - 1;

  const needsThreeDigits = bits >= 100;

  let minDotSize: number;
  let maxDotSize: number;

  if (bitsPerRow >= 16) {
    minDotSize = needsThreeDigits ? 26 : 18;
    maxDotSize = needsThreeDigits ? 36 : 28;
  } else {
    minDotSize = needsThreeDigits ? 24 : 16;
    maxDotSize = needsThreeDigits ? 32 : 24;
  }

  const calculatedDotSize = (availableWidth - totalGaps * spacing) / bitsPerRow;
  // Fitted, the row is never wider than its container
  const dotSize = Math.max(Math.min(calculatedDotSize, maxDotSize), fit ? 0 : minDotSize);

  const rowHeight = dotSize;
  const rowSpacing = 6;

  return { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing };
}

export function getBitsMapperCanvasSize(layout: BitsMapperLayout): {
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
export function drawBitsMapper(
  ctx: DrawingContext,
  bits: BitIntResolution,
  intValue: bigint,
  layout: BitsMapperLayout,
  colors: BitsMapperColors,
  hoveredBitIndex: number | null
): void {
  const { bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;
  const { fillColor, emptyColor, fontColor, setTextColor } = colors;

  const needsThreeDigits = bits >= 100;
  const baseFontSize = needsThreeDigits
    ? Math.max(Math.min(dotSize * 0.45, 10), 7)
    : Math.max(Math.min(dotSize * 0.6, 11), 7);
  const fontFamily = 'system-ui, sans-serif';

  for (let i = 0; i < bits; i++) {
    const bitIndex = bits - i - 1;
    const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;
    const isHovered = bitIndex === hoveredBitIndex;

    const row = Math.floor(i / bitsPerRow);
    const col = i % bitsPerRow;

    const x = padding + col * (dotSize + spacing);
    const y = padding + row * (rowHeight + rowSpacing);

    // Rounded rectangle background
    ctx.save();
    const radius = Math.min(dotSize * 0.2, 3);

    if (isSet) {
      ctx.beginPath();
      if (isHovered) {
        ctx.roundRect(x + 1, y + 1, dotSize - 2, dotSize - 2, Math.max(radius - 1, 1));
      } else {
        ctx.roundRect(x, y, dotSize, dotSize, radius);
      }
      ctx.fillStyle = fillColor;
      ctx.fill();
    }

    // Stroke (always at full size)
    ctx.beginPath();
    ctx.roundRect(x, y, dotSize, dotSize, radius);
    ctx.strokeStyle = emptyColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Hover highlight
    if (isHovered) {
      ctx.strokeStyle = fillColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();

    // Bit index label
    ctx.save();
    ctx.fillStyle = isSet ? setTextColor : fontColor;
    ctx.font = `${isSet ? 'bold ' : ''}${baseFontSize}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const labelNum = bitIndex + 1;
    ctx.fillText(String(labelNum), x + dotSize / 2, y + dotSize / 2);
    ctx.restore();
  }
}

// --- React Component ---

interface BitsMapperProps {
  bits: BitIntResolution;
  intValue: bigint;
  locked?: boolean;
  /** A display only (Bits Monitor): no clicks, no hover highlight */
  readOnly?: boolean;
  /** As many bits a row as fit the container: 8, 16 or 32 */
  fit?: boolean;
  onBitToggle?: (bitIndex: number) => void;
  onBitHover?: (bitIndex: number | null) => void;
  onChange?: (value: bigint) => void;
}

function BitsMapperComponent({
  bits,
  intValue,
  locked = false,
  readOnly = false,
  fit = false,
  onBitToggle,
  onBitHover,
  onChange,
}: BitsMapperProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredBitIndex, setHoveredBitIndex] = useState<number | null>(null);
  const layoutRef = useRef<BitsMapperLayout | null>(null);
  const canvasScale = useCanvasScale();
  const colors = useDrawnColors(COLORS);
  const { t } = useTranslation();

  const computeLayout = useCallback(() => {
    const containerWidth = containerRef.current?.clientWidth || 360;
    return computeBitsMapperLayout(bits, containerWidth, fit);
  }, [bits, fit]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const layout = computeLayout();
    layoutRef.current = layout;

    const { width: canvasWidth, height: canvasHeight } = getBitsMapperCanvasSize(layout);
    const ctx = prepareCanvas(canvas, canvasWidth, canvasHeight, canvasScale, {
      maxBackingSize: fit ? FITTED_BACKING_SIZE : undefined,
    });
    if (!ctx) return;

    drawBitsMapper(ctx, bits, intValue, layout, colors, hoveredBitIndex);
    registerCanvasExport(canvas, svg => drawBitsMapper(svg, bits, intValue, layout, colors, null));
  }, [computeLayout, bits, intValue, hoveredBitIndex, canvasScale, colors, fit]);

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
    (clientX: number, clientY: number): number | null => {
      const canvas = canvasRef.current;
      const layout = layoutRef.current;
      if (!canvas || !layout) return null;

      // The drawn canvas's own size: it's narrower than its container when the bits are few
      const rect = canvas.getBoundingClientRect();
      const scale = rect.width / getBitsMapperCanvasSize(layout).width;
      const x = (clientX - rect.left) / scale;
      const y = (clientY - rect.top) / scale;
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
      const bitIndex = getBitIndexFromPoint(e.clientX, e.clientY);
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

      const bitIndex = getBitIndexFromPoint(e.clientX, e.clientY);
      if (bitIndex !== null) {
        if (onBitToggle) {
          onBitToggle(bitIndex);
        }

        if (onChange) {
          const newValue = intValue ^ (1n << BigInt(bitIndex));
          const mask = (1n << BigInt(bits)) - 1n;
          const maskedValue = newValue & mask;
          onChange(maskedValue);
        }
      }
    },
    [onBitToggle, onChange, getBitIndexFromPoint, intValue, bits]
  );

  return (
    <div ref={containerRef} className={styles.container}>
      {readOnly ? (
        <canvas ref={canvasRef} aria-label={t('controls.bitsCanvasLabel', { bits })} role="img" />
      ) : (
        <canvas
          ref={canvasRef}
          onPointerDown={locked ? undefined : handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          aria-label={t('controls.bitsMapperLabel', { bits })}
          // Locked, it's only read: a press on it is one on what is around it
          role={locked ? 'img' : 'application'}
          data-node-control={locked ? undefined : ''}
        />
      )}
    </div>
  );
}

export const BitsMapper = memo(BitsMapperComponent);
