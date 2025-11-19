import { memo, useEffect, useRef, useCallback, useState } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import styles from './bits-mapper.module.scss';

interface BitsMapperProps {
  bits: BitIntResolution;
  intValue: bigint;
  locked?: boolean;
  onBitToggle?: (bitIndex: number) => void;
  onBitHover?: (bitIndex: number | null) => void;
  onChange?: (value: bigint) => void;
}

function BitsMapperComponent({
  bits,
  intValue,
  locked = false,
  onBitToggle,
  onBitHover,
  onChange,
}: BitsMapperProps) {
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
    const containerWidth = containerRef.current?.clientWidth || 360;

    // Max 16 bits per row (bigger bits need less per row)
    const bitsPerRow = bits > 16 ? 16 : bits;
    const rows = Math.ceil(bits / bitsPerRow);

    // Calculate dot size based on available width
    const padding = 8;
    const spacing = 3; // 3px between bits
    const availableWidth = containerWidth - padding * 2;
    const totalGaps = bitsPerRow - 1;

    // Minimum size based on whether we need to fit 3-digit numbers (100+)
    const needsThreeDigits = bits >= 100;

    // Adjust size based on bits per row: bigger for 16/row, normal for 8/row
    let minDotSize: number;
    let maxDotSize: number;

    if (bitsPerRow === 16) {
      // Bigger bits for 16/row layout
      minDotSize = needsThreeDigits ? 26 : 18;
      maxDotSize = needsThreeDigits ? 36 : 28;
    } else {
      // Normal size for 8 or fewer bits per row
      minDotSize = needsThreeDigits ? 24 : 16;
      maxDotSize = needsThreeDigits ? 32 : 24;
    }

    const calculatedDotSize = (availableWidth - totalGaps * spacing) / bitsPerRow;
    const dotSize = Math.max(Math.min(calculatedDotSize, maxDotSize), minDotSize);

    const rowHeight = dotSize;
    const rowSpacing = 6;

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
    const fontColor = rootStyles.getPropertyValue('--color')?.trim() || '#ddd';

    // Font settings for bit indices
    // For 3-digit numbers, use smaller font; for 1-2 digits, larger font
    const needsThreeDigits = bits >= 100;
    const baseFontSize = needsThreeDigits
      ? Math.max(Math.min(dotSize * 0.45, 10), 7)
      : Math.max(Math.min(dotSize * 0.6, 11), 7);
    const fontFamily = 'system-ui, sans-serif';

    // Draw bits as rounded rectangles with indices (MSB to LSB, left to right, top to bottom)
    for (let i = 0; i < bits; i++) {
      const bitIndex = bits - i - 1; // MSB first
      const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;
      const isHovered = bitIndex === hoveredBitIndex;

      // Calculate position
      const row = Math.floor(i / bitsPerRow);
      const col = i % bitsPerRow;

      const x = padding + col * (dotSize + spacing);
      const y = padding + row * (rowHeight + rowSpacing);

      // Draw rounded rectangle background
      ctx.save();
      const radius = Math.min(dotSize * 0.2, 3);

      // Draw fill (inset by 1px when both set and hovered for gap effect)
      if (isSet) {
        ctx.beginPath();
        if (isHovered) {
          // Smaller fill to create 1px gap from stroke
          ctx.roundRect(x + 1, y + 1, dotSize - 2, dotSize - 2, Math.max(radius - 1, 1));
        } else {
          ctx.roundRect(x, y, dotSize, dotSize, radius);
        }
        ctx.fillStyle = fillColor;
        ctx.fill();
      }

      // Draw stroke (always at full size)
      ctx.beginPath();
      ctx.roundRect(x, y, dotSize, dotSize, radius);
      ctx.strokeStyle = emptyColor;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Draw hover highlight border
      if (isHovered) {
        ctx.strokeStyle = fillColor;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.restore();

      // Draw bit index label
      ctx.save();
      ctx.fillStyle = isSet ? '#000' : fontColor;
      ctx.font = `${isSet ? 'bold ' : ''}${baseFontSize}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const labelNum = bitIndex + 1;
      ctx.fillText(String(labelNum), x + dotSize / 2, y + dotSize / 2);
      ctx.restore();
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
      // Max 16 bits per row (bigger bits need less per row)
      const bitsPerRow = bits > 16 ? 16 : bits;
      const rows = Math.ceil(bits / bitsPerRow);
      const padding = 8;
      const spacing = 3;
      const availableWidth = canvasWidth - padding * 2;
      const totalGaps = bitsPerRow - 1;

      // Minimum size based on whether we need to fit 3-digit numbers (100+)
      const needsThreeDigits = bits >= 100;

      // Adjust size based on bits per row: bigger for 16/row, normal for 8/row
      let minDotSize: number;
      let maxDotSize: number;

      if (bitsPerRow === 16) {
        // Bigger bits for 16/row layout
        minDotSize = needsThreeDigits ? 26 : 18;
        maxDotSize = needsThreeDigits ? 36 : 28;
      } else {
        // Normal size for 8 or fewer bits per row
        minDotSize = needsThreeDigits ? 24 : 16;
        maxDotSize = needsThreeDigits ? 32 : 24;
      }

      const calculatedDotSize = (availableWidth - totalGaps * spacing) / bitsPerRow;
      const dotSize = Math.max(Math.min(calculatedDotSize, maxDotSize), minDotSize);

      const rowHeight = dotSize;
      const rowSpacing = 6;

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
        // Call onBitToggle if provided (for custom handling)
        if (onBitToggle) {
          onBitToggle(bitIndex);
        }

        // Call onChange if provided (for value updates)
        if (onChange) {
          // Toggle the bit
          const newValue = intValue ^ (1n << BigInt(bitIndex));
          // Mask to current bits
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
      <canvas
        ref={canvasRef}
        onPointerDown={locked ? undefined : handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        aria-label={`Bit mapper (${bits} bits)`}
        role="application"
      />
    </div>
  );
}

export const BitsMapper = memo(BitsMapperComponent);
