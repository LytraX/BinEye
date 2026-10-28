import { memo, useEffect, useRef, useCallback } from 'react';
import cc from 'classcat';
import { drawRoundedRect } from '@utils/graphics/canvas';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@/words/features/calculator/export/canvas-export';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import styles from './bits.module.scss';

export interface BitsLabel {
  from: number; // starting bit index (0 = least significant)
  bits: number; // number of bits in label
  label: string; // text label
  bgcolor: string; // background color (CSS color string)
  fgcolor: string; // foreground color (CSS color string)
}

export interface BitsColors {
  selectedColor: string;
  borderColor: string;
  fontColor: string;
  bitBgColor: string;
}

/** Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. */
export function drawBits(
  ctx: DrawingContext,
  bits: BitIntResolution,
  intValue: bigint,
  xPositions: number[],
  cellHeight: number,
  baseLabelsHeight: number,
  colors: BitsColors,
  focused: boolean,
  labels?: BitsLabel[]
): void {
  const { selectedColor, borderColor, fontColor, bitBgColor } = colors;

  const baseFontSize = 9;
  const fontFamily = 'system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const bitsAlpha = focused ? 1 : 0.7;

  for (let i = 0; i < bits; i++) {
    const bitIndex = bits - i - 1;
    const x0 = xPositions[i];
    const x1 = xPositions[i + 1];
    const width = x1 - x0;
    const x = x0;
    const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;

    // Cell with rounded corners
    ctx.save();
    drawRoundedRect(ctx, x + 0, baseLabelsHeight + 0.5, width - 1, cellHeight - 1, 3);

    ctx.globalAlpha = bitsAlpha;

    if (isSet) {
      ctx.fillStyle = selectedColor;
      ctx.fill();
    } else if (bitBgColor !== 'transparent') {
      ctx.fillStyle = bitBgColor;
      ctx.fill();
    }

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Label
    const labelNum = bitIndex + 1;

    ctx.save();
    ctx.globalAlpha = bitsAlpha;
    ctx.fillStyle = isSet ? '#000' : fontColor;
    ctx.font = `${isSet ? 'bold ' : ''}${baseFontSize}px ${fontFamily}`;
    const rotate = labelNum >= 100;

    if (rotate) {
      const prevBaseline: CanvasTextBaseline = ctx.textBaseline;
      ctx.textBaseline = 'middle';
      ctx.translate(x + width / 2, cellHeight / 2 + baseLabelsHeight);
      ctx.rotate((-78 * Math.PI) / 180);
      ctx.fillText(String(labelNum), 0, 0);
      ctx.textBaseline = prevBaseline;
    } else {
      const m = ctx.measureText(String(labelNum));
      const ascent = m.actualBoundingBoxAscent || baseFontSize * 0.8;
      const descent = m.actualBoundingBoxDescent || baseFontSize * 0.2;
      const textHeight = ascent + descent;
      const baselineY = (cellHeight - textHeight) / 2 + ascent + baseLabelsHeight;
      ctx.fillText(String(labelNum), x + width / 2 - 1, baselineY + 0.5);
    }

    ctx.restore();
  }

  // Custom labels
  if (!labels || labels.length === 0) {
    return;
  }

  const labelAlpha = focused ? 0.8 : 0.4;

  for (const lbl of labels) {
    if (lbl.from < 0 || lbl.from >= bits || lbl.bits <= 0 || lbl.from + lbl.bits > bits) {
      continue;
    }
    const x0 = xPositions[bits - (lbl.from + lbl.bits)];
    const x1 = xPositions[bits - lbl.from];
    const width = x1 - x0;
    const x = x0;

    // Background
    ctx.save();
    ctx.globalAlpha = labelAlpha;
    ctx.fillStyle = lbl.bgcolor;
    drawRoundedRect(ctx, x + 0, 1, width - 1, baseLabelsHeight - 2, 3);
    ctx.fill();

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // Text
    ctx.save();
    ctx.globalAlpha = labelAlpha;
    ctx.fillStyle = lbl.fgcolor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl.label, x + width / 2, (baseLabelsHeight + 1) / 2);
    ctx.restore();
  }
}

// --- React Component ---

interface BitsProps {
  bits: BitIntResolution;
  intValue: bigint;
  focused: boolean;
  labels?: BitsLabel[];
  onBitPress?: (bitIndex: number) => void;
}

function BitsComponent({ bits, intValue, focused, labels, onBitPress }: BitsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const xPositionsRef = useRef<number[] | null>(null);
  const canvasScale = useCanvasScale();

  const BaseCellHeight = bits >= 100 ? 24 : 16;
  const BaseLabelsHeight = labels && labels.length > 0 ? 17 : 0;

  const computeCellMetrics = useCallback(() => {
    const containerWidth = containerRef.current?.clientWidth;
    const cellHeight = BaseCellHeight;

    if (!containerWidth) {
      return { cellWidth: 20, cellHeight, totalWidth: 20 * bits };
    }

    return {
      cellWidth: containerWidth / bits,
      cellHeight,
      totalWidth: containerWidth - 1,
    };
  }, [bits, BaseCellHeight]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const { cellHeight, totalWidth } = computeCellMetrics();

    // Build integer x positions with remainder distribution
    const xPositions: number[] = new Array(bits + 1);
    xPositions[0] = 0;
    const baseWidth = Math.floor(totalWidth / bits);
    let remainder = totalWidth - baseWidth * bits;

    for (let i = 0; i < bits; i++) {
      const extra = remainder > 0 ? 1 : 0;

      if (remainder > 0) {
        remainder--;
      }

      xPositions[i + 1] = xPositions[i] + baseWidth + extra;
    }

    xPositions[bits] = totalWidth;
    xPositionsRef.current = xPositions;

    const ctx = prepareCanvas(canvas, totalWidth, cellHeight + BaseLabelsHeight, canvasScale);

    if (!ctx) {
      return;
    }

    const rootStyles = getComputedStyle(document.documentElement);
    const colors: BitsColors = {
      selectedColor:
        rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c',
      borderColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
      fontColor: rootStyles.getPropertyValue('--color')?.trim() || '#ddd',
      bitBgColor: rootStyles.getPropertyValue('--bitnum-bit-bg-color')?.trim() || 'transparent',
    };

    drawBits(
      ctx,
      bits,
      intValue,
      xPositions,
      cellHeight,
      BaseLabelsHeight,
      colors,
      focused,
      labels
    );
    registerCanvasExport(canvas, svg =>
      drawBits(
        svg,
        bits,
        intValue,
        xPositions,
        cellHeight,
        BaseLabelsHeight,
        colors,
        focused,
        labels
      )
    );
  }, [computeCellMetrics, bits, BaseLabelsHeight, focused, labels, intValue, canvasScale]);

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

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.stopPropagation();
      e.preventDefault();

      const canvas = canvasRef.current;

      if (!canvas) {
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const xs = xPositionsRef.current;
      let i = -1;

      if (xs) {
        let lo = 0;
        let hi = xs.length - 2;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;

          if (x < xs[mid]) {
            hi = mid - 1;
          } else if (x >= xs[mid + 1]) {
            lo = mid + 1;
          } else {
            i = mid;
            break;
          }
        }

        if (lo > hi) {
          i = Math.min(Math.max(Math.floor((x / rect.width) * bits), 0), bits - 1);
        }
      } else {
        i = Math.min(Math.max(Math.floor((x / rect.width) * bits), 0), bits - 1);
      }

      if (i < 0 || i >= bits) {
        return;
      }

      const bitIndex = bits - i - 1;
      onBitPress?.(bitIndex);
    },
    [bits, onBitPress]
  );

  return (
    <div
      ref={containerRef}
      style={{ '--base-height': `${BaseCellHeight + BaseLabelsHeight}px` } as React.CSSProperties}
      className={cc([styles.container, { [styles.vertical]: bits >= 100 }])}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        aria-label={`Bit field (${bits} bits)`}
        role="application"
      />
    </div>
  );
}

export const Bits = memo(BitsComponent);
