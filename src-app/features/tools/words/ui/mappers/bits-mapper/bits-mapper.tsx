import { memo, useEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from '@i18n';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@/words/features/calculator/export/canvas-export';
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
}

export function computeBitsMapperLayout(
  bits: BitIntResolution,
  containerWidth: number
): BitsMapperLayout {
  const bitsPerRow = bits > 16 ? 16 : bits;
  const rows = Math.ceil(bits / bitsPerRow);
  const padding = 8;
  const spacing = 3;
  const availableWidth = containerWidth - padding * 2;
  const totalGaps = bitsPerRow - 1;

  const needsThreeDigits = bits >= 100;

  let minDotSize: number;
  let maxDotSize: number;

  if (bitsPerRow === 16) {
    minDotSize = needsThreeDigits ? 26 : 18;
    maxDotSize = needsThreeDigits ? 36 : 28;
  } else {
    minDotSize = needsThreeDigits ? 24 : 16;
    maxDotSize = needsThreeDigits ? 32 : 24;
  }

  const calculatedDotSize = (availableWidth - totalGaps * spacing) / bitsPerRow;
  const dotSize = Math.max(Math.min(calculatedDotSize, maxDotSize), minDotSize);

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
  const { fillColor, emptyColor, fontColor } = colors;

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
    ctx.fillStyle = isSet ? '#000' : fontColor;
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
  onBitToggle?: (bitIndex: number) => void;
  onBitHover?: (bitIndex: number | null) => void;
  onChange?: (value: bigint) => void;
}

function BitsMapperComponent({
  bits,
  intValue,
  locked = false,
  readOnly = false,
  onBitToggle,
  onBitHover,
  onChange,
}: BitsMapperProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoveredBitIndex, setHoveredBitIndex] = useState<number | null>(null);
  const layoutRef = useRef<BitsMapperLayout | null>(null);
  const canvasScale = useCanvasScale();
  const { t } = useTranslation();

  const computeLayout = useCallback(() => {
    const containerWidth = containerRef.current?.clientWidth || 360;
    return computeBitsMapperLayout(bits, containerWidth);
  }, [bits]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const layout = computeLayout();
    layoutRef.current = layout;

    const { width: canvasWidth, height: canvasHeight } = getBitsMapperCanvasSize(layout);
    const ctx = prepareCanvas(canvas, canvasWidth, canvasHeight, canvasScale);
    if (!ctx) return;

    const rootStyles = getComputedStyle(document.documentElement);
    const colors: BitsMapperColors = {
      fillColor: rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c',
      emptyColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
      fontColor: rootStyles.getPropertyValue('--color')?.trim() || '#ddd',
    };

    drawBitsMapper(ctx, bits, intValue, layout, colors, hoveredBitIndex);
    registerCanvasExport(canvas, svg => drawBitsMapper(svg, bits, intValue, layout, colors, null));
  }, [computeLayout, bits, intValue, hoveredBitIndex, canvasScale]);

  useEffect(() => {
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

    window.addEventListener('resize', handleResize);
    let ro: ResizeObserver | undefined;

    if (containerRef.current && 'ResizeObserver' in window) {
      ro = new ResizeObserver(handleResize);
      ro.observe(containerRef.current);
    }

    return () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      window.removeEventListener('resize', handleResize);
      if (ro) {
        ro.disconnect();
      }
    };
  }, [redraw]);

  const getBitIndexFromPoint = useCallback(
    (x: number, y: number, canvasWidth: number): number | null => {
      const layout = computeBitsMapperLayout(bits, canvasWidth);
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
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = canvas.getBoundingClientRect();
      const canvasWidth = container.clientWidth;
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

      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = canvas.getBoundingClientRect();
      const canvasWidth = container.clientWidth;
      const scale = rect.width / canvasWidth;

      const x = (e.clientX - rect.left) / scale;
      const y = (e.clientY - rect.top) / scale;

      const bitIndex = getBitIndexFromPoint(x, y, canvasWidth);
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
        <canvas
          ref={canvasRef}
          aria-label={t('tools.words.bitsCanvasLabel', { bits })}
          role="img"
        />
      ) : (
        <canvas
          ref={canvasRef}
          onPointerDown={locked ? undefined : handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          aria-label={t('tools.words.bitsMapperLabel', { bits })}
          role="application"
        />
      )}
    </div>
  );
}

export const BitsMapper = memo(BitsMapperComponent);
