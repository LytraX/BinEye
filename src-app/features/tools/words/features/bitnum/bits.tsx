import { memo, useEffect, useRef, useCallback, useState } from 'react';
import cc from 'classcat';
import { drawRoundedRect } from '@utils/graphics/canvas';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@/words/features/calculator/export/canvas-export';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { cellEdges, gridTiles } from './bit-grid-tiles';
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

/**
 * Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. With `part`
 * (an x range in CSS px), only the cells and labels that reach into it are drawn: a tile of the
 * grid, whose canvas clips the rest.
 */
export function drawBits(
  ctx: DrawingContext,
  bits: BitIntResolution,
  intValue: bigint,
  xPositions: number[],
  cellHeight: number,
  baseLabelsHeight: number,
  colors: BitsColors,
  focused: boolean,
  labels?: BitsLabel[],
  part?: { from: number; to: number }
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

    // A cell's left border reaches half a px left of x0, into the tile before
    if (part && (x1 <= part.from || x0 > part.to)) {
      continue;
    }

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

    if (part && (x1 <= part.from || x0 > part.to)) {
      continue;
    }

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
  // The grid's canvases, left to right: several when it is wider than one canvas renders sharp
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const tilesRef = useRef<HTMLSpanElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const xPositionsRef = useRef<number[] | null>(null);
  const [tileCount, setTileCount] = useState(1);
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
    const container = containerRef.current;

    if (!container) {
      return;
    }

    const { cellHeight, totalWidth } = computeCellMetrics();
    const xPositions = cellEdges(totalWidth, bits);
    xPositionsRef.current = xPositions;

    const tiles = gridTiles(xPositions, canvasScale);

    if (tiles.length !== tileCount) {
      // Render that many canvases first; the effect then draws them
      setTileCount(tiles.length);
      return;
    }

    // The block sets its own set-bit colour (focused or not); the others are inherited. Read after
    // `clientWidth` above, so this doesn't force another layout.
    const blockStyles = getComputedStyle(container);
    const colors: BitsColors = {
      selectedColor:
        blockStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c',
      borderColor: blockStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
      fontColor: blockStyles.getPropertyValue('--color')?.trim() || '#ddd',
      bitBgColor: blockStyles.getPropertyValue('--bitnum-bit-bg-color')?.trim() || 'transparent',
    };
    const height = cellHeight + BaseLabelsHeight;

    tiles.forEach(({ from, to }, t) => {
      const canvas = canvasRefs.current[t];
      const left = xPositions[from];
      const right = xPositions[to];
      // CPU-backed: an accelerated canvas is a composited layer of its own (~100 at 1024 bits)
      const ctx =
        canvas &&
        prepareCanvas(canvas, right - left, height, canvasScale, { willReadFrequently: true });

      if (!ctx) {
        return;
      }

      ctx.translate(-left, 0);
      drawBits(
        ctx,
        bits,
        intValue,
        xPositions,
        cellHeight,
        BaseLabelsHeight,
        colors,
        focused,
        labels,
        tiles.length > 1 ? { from: left, to: right } : undefined
      );
    });

    // One vector drawing of the whole grid, on the first canvas (the others skip the export)
    const first = canvasRefs.current[0];

    if (first) {
      registerCanvasExport(
        first,
        svg =>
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
          ),
        tiles.length > 1 ? (tilesRef.current ?? undefined) : undefined
      );
    }
  }, [
    computeCellMetrics,
    bits,
    BaseLabelsHeight,
    focused,
    labels,
    intValue,
    canvasScale,
    tileCount,
  ]);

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
    (e: React.PointerEvent<HTMLSpanElement>) => {
      e.stopPropagation();
      e.preventDefault();

      // The tiles' box: x in the whole grid's CSS px, whichever tile was hit
      const rect = e.currentTarget.getBoundingClientRect();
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
      <span
        ref={tilesRef}
        className={styles.tiles}
        onPointerDown={handlePointerDown}
        aria-label={`Bit field (${bits} bits)`}
        role="application"
      >
        {Array.from({ length: tileCount }, (_, t) => (
          <canvas
            key={t}
            ref={canvas => {
              canvasRefs.current[t] = canvas;
            }}
            data-export={t > 0 ? 'skip' : undefined}
          />
        ))}
      </span>
    </div>
  );
}

export const Bits = memo(BitsComponent);
