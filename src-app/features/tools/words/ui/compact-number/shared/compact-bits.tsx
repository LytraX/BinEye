import { memo, useEffect, useRef, useCallback, useState } from 'react';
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
  const [hoveredBitIndex, setHoveredBitIndex] = useState<number | null>(null);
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
    const dotSize = Math.min((availableWidth - totalGaps * spacing) / bitsPerRow, 10);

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

    // Reset transform to prevent accumulation, then scale
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Colors from CSS variables
    const rootStyles = getComputedStyle(document.documentElement);
    const fillColor =
      rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c';
    const emptyColor = rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555';

    // Draw bits as dots (MSB to LSB, left to right, top to bottom)
    for (let i = 0; i < bits; i++) {
      const bitIndex = bits - i - 1; // MSB first
      const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;
      const isHovered = bitIndex === hoveredBitIndex;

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

      // Draw hover highlight border
      if (isHovered) {
        ctx.beginPath();
        ctx.arc(x + dotSize / 2, y + dotSize / 2, dotSize / 2 + 1, 0, Math.PI * 2);
        ctx.strokeStyle = fillColor;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }, [computeLayout, bits, intValue, hoveredBitIndex]);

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
    (x: number, y: number, canvasWidth: number): number | null => {
      // Recalculate layout based on ACTUAL canvas width to avoid stale values
      const bitsPerRow = bits > 32 ? 32 : bits;
      const rows = Math.ceil(bits / bitsPerRow);
      const padding = 2;
      const spacing = 2;
      const availableWidth = canvasWidth - padding * 2;
      const totalGaps = bitsPerRow - 1;
      const dotSize = Math.min((availableWidth - totalGaps * spacing) / bitsPerRow, 10);
      const rowHeight = dotSize;
      const rowSpacing = 4;

      // Determine row by splitting the y-space evenly
      const rowIndex = Math.floor((y - padding) / (rowHeight + rowSpacing));
      if (rowIndex < 0 || rowIndex >= rows) return null;

      // Determine column by splitting the x-space evenly
      const colIndex = Math.floor((x - padding) / (dotSize + spacing));
      if (colIndex < 0 || colIndex >= bitsPerRow) return null;

      // Calculate the linear bit position
      const i = rowIndex * bitsPerRow + colIndex;
      if (i >= bits) return null;

      // Return the bit index (MSB first)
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

      // Calculate scale factor (handles parent zoom/transforms)
      const scale = rect.width / canvasWidth;

      // Convert mouse position from scaled space to unscaled space
      const x = (e.clientX - rect.left) / scale;
      const y = (e.clientY - rect.top) / scale;

      const bitIndex = getBitIndexFromPoint(x, y, canvasWidth);

      // Update local hover state for visual feedback
      setHoveredBitIndex(bitIndex);

      // Call parent callback if provided
      if (onBitHover) {
        onBitHover(bitIndex);
      }
    },
    [onBitHover, getBitIndexFromPoint]
  );

  const handlePointerLeave = useCallback(() => {
    // Clear local hover state
    setHoveredBitIndex(null);

    // Call parent callback if provided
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
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = canvas.getBoundingClientRect();
      const canvasWidth = container.clientWidth;

      // Calculate scale factor (handles parent zoom/transforms)
      const scale = rect.width / canvasWidth;

      // Convert mouse position from scaled space to unscaled space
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
        aria-label={`Compact bit field (${bits} bits)`}
        role="application"
      />
    </div>
  );
}

export const CompactBits = memo(CompactBitsComponent);
