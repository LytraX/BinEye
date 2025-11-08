import { memo, useEffect, useRef, useCallback } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import styles from './compact-bits.module.scss';

interface CompactBitsProps {
  bits: BitIntResolution;
  intValue: bigint;
  onBitToggle?: (bitIndex: number) => void;
  onBitHover?: (bitIndex: number | null) => void;
}

function CompactBitsComponent({ bits, intValue, onBitToggle, onBitHover }: CompactBitsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<{
    rows: number;
    bitsPerRow: number;
    dotSize: number;
    spacing: number;
    padding: number;
    rowHeight: number;
    rowSpacing: number;
  } | null>(null);

  // Determine layout based on bit count
  const computeLayout = useCallback(() => {
    const containerWidth = containerRef.current?.clientWidth || 90;

    // For bits > 32, use multiple rows
    const bitsPerRow = bits > 32 ? 32 : bits;
    const rows = Math.ceil(bits / bitsPerRow);

    // Calculate dot size based on available width
    // For 8 bits in 90px with 2px gaps:
    // 90px = padding + (8 * dotSize) + (7 * 2px gaps)
    // 90px = padding + (8 * dotSize) + 14px
    // Assuming 2px padding on each side (4px total):
    // 86px = (8 * dotSize) + 14px
    // 72px = 8 * dotSize
    // dotSize = 9px for 8 bits
    const padding = 2;
    const spacing = 2; // 2px between dots
    const availableWidth = containerWidth - padding * 2;
    const totalGaps = bitsPerRow - 1;
    const dotSize = (availableWidth - totalGaps * spacing) / bitsPerRow;

    const rowHeight = dotSize;
    const rowSpacing = 4;

    return { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing };
  }, [bits]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const layout = computeLayout();
    layoutRef.current = layout;

    const { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;

    // Calculate canvas dimensions
    const canvasWidth = padding * 2 + bitsPerRow * dotSize + (bitsPerRow - 1) * spacing;
    const canvasHeight = padding * 2 + rows * rowHeight + (rows - 1) * rowSpacing;

    const dpr = window.devicePixelRatio || 1;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    if (canvas.width !== canvasWidth * dpr || canvas.height !== canvasHeight * dpr) {
      canvas.width = canvasWidth * dpr;
      canvas.height = canvasHeight * dpr;
      canvas.style.width = canvasWidth + 'px';
      canvas.style.height = canvasHeight + 'px';
    }

    // Clear with transparency
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.scale(dpr, dpr);

    // Colors from CSS variables
    const rootStyles = getComputedStyle(document.documentElement);
    const fillColor =
      rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c';
    const emptyColor = rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555';

    // Draw bits as dots (MSB to LSB, left to right, top to bottom)
    for (let i = 0; i < bits; i++) {
      const bitIndex = bits - i - 1; // MSB first
      const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;

      // Calculate position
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
    }
  }, [bits, intValue, computeLayout]);

  // Redraw on value changes
  useEffect(() => {
    redraw();
  }, [redraw]);

  // Redraw on resize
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
    (x: number, y: number): number | null => {
      const layout = layoutRef.current;
      if (!layout) return null;

      const { rows, bitsPerRow, dotSize, spacing, padding, rowHeight, rowSpacing } = layout;

      // Determine which row was clicked
      const row = Math.floor((y - padding) / (rowHeight + rowSpacing));
      if (row < 0 || row >= rows) return null;

      // Determine which column was clicked using rectangular hit areas
      const xInRow = x - padding;

      // Calculate which bit column was clicked
      let col = -1;
      for (let c = 0; c < bitsPerRow; c++) {
        const bitX = c * (dotSize + spacing);
        const bitXEnd = c === bitsPerRow - 1 ? bitX + dotSize : bitX + dotSize + spacing;

        if (xInRow >= bitX && xInRow < bitXEnd) {
          col = c;
          break;
        }
      }

      if (col < 0 || col >= bitsPerRow) return null;

      const i = row * bitsPerRow + col;
      if (i >= bits) return null;

      return bits - i - 1; // MSB first
    },
    [bits]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!onBitHover) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const bitIndex = getBitIndexFromPoint(x, y);
      onBitHover(bitIndex);
    },
    [onBitHover, getBitIndexFromPoint]
  );

  const handlePointerLeave = useCallback(() => {
    if (onBitHover) {
      onBitHover(null);
    }
  }, [onBitHover]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.stopPropagation();
      e.preventDefault();

      // Only handle left click (button 0)
      if (e.button !== 0) return;

      if (!onBitToggle) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const bitIndex = getBitIndexFromPoint(x, y);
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
        aria-label={`Compact bit field (${bits} bits)`}
        role="application"
      />
    </div>
  );
}

export const CompactBits = memo(CompactBitsComponent);
