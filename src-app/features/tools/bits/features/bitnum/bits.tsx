import { memo, useEffect, useRef, useCallback } from 'react';
import cc from 'classcat';
import { BitIntResolution } from '@domain/types';
import styles from './bits.module.scss';

export interface BitsLabel {
  from: number; // starting bit index (0 = least significant)
  bits: number; // number of bits in label
  label: string; // text label
  bgcolor: string; // background color (CSS color string)
  fgcolor: string; // foreground color (CSS color string)
}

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

  // Layout constants (height matches previous DOM variant)
  // Add +1px height when bits > 99 for better vertical alignment
  const BaseCellHeight = bits >= 100 ? 24 : 16;
  const BaseLabelsHeight = labels && labels.length > 0 ? 17 : 0;

  // Distribute bits evenly across container width (flex:1 equivalent per bit)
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

    // Build integer x positions with exact total using remainder distribution for perfectly even coverage.
    // This avoids cumulative rounding error and sub-pixel gaps that can drop a stroke.
    const xPositions: number[] = new Array(bits + 1);
    xPositions[0] = 0;
    const baseWidth = Math.floor(totalWidth / bits);
    let remainder = totalWidth - baseWidth * bits; // distribute +1 over first 'remainder' cells
    // Rounded rectangle helper (restore for per-cell rounding)
    const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number) => {
      // ctx is guaranteed non-null here
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const c = ctx!;
      const rr = Math.min(r, w / 2, h / 2);
      c.beginPath();
      c.moveTo(x + rr, y);
      c.lineTo(x + w - rr, y);
      c.quadraticCurveTo(x + w, y, x + w, y + rr);
      c.lineTo(x + w, y + h - rr);
      c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      c.lineTo(x + rr, y + h);
      c.quadraticCurveTo(x, y + h, x, y + h - rr);
      c.lineTo(x, y + rr);
      c.quadraticCurveTo(x, y, x + rr, y);
      c.closePath();
    };

    for (let i = 0; i < bits; i++) {
      const extra = remainder > 0 ? 1 : 0;

      if (remainder > 0) {
        remainder--;
      }

      xPositions[i + 1] = xPositions[i] + baseWidth + extra;
    }

    // Safety: ensure final matches totalWidth (in case of float input)
    xPositions[bits] = totalWidth;
    xPositionsRef.current = xPositions;

    const logicalWidth = totalWidth;
    const logicalHeight = cellHeight + BaseLabelsHeight;
    const dpr = window.devicePixelRatio || 1;

    if (canvas.width !== logicalWidth * dpr) {
      canvas.width = logicalWidth * dpr;
      canvas.height = logicalHeight * dpr;
      canvas.style.width = logicalWidth + 'px';
      canvas.style.height = logicalHeight + 'px';
    }

    const ctx = canvas.getContext('2d');

    if (!ctx) {
      return;
    }

    if (ctx.reset) {
      ctx.reset();
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    ctx.scale(dpr, dpr);

    // Colors from CSS variables
    const rootStyles = getComputedStyle(document.documentElement);
    const selectedColor =
      rootStyles.getPropertyValue('--bitnum-selected-bit-color')?.trim() || '#f9e65c';
    const borderColor = rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555';
    const fontColor = rootStyles.getPropertyValue('--color')?.trim() || '#ddd';
    const bitBgRaw = rootStyles.getPropertyValue('--bitnum-bit-bg-color');
    const bitBgColor = bitBgRaw ? bitBgRaw.trim() : 'transparent';

    // Leave canvas background transparent so parent (selected/unselected) background shows through.

    // Font: 9px per SCSS; bold when selected
    const baseFontSize = 9;
    const fontFamily = 'system-ui, sans-serif';
    ctx.textAlign = 'center';
    // We'll switch baseline dynamically: alphabetic for precise vertical centering of non-rotated text
    ctx.textBaseline = 'alphabetic';

    // Label density
    // Always show all labels (performance acceptable with canvas)
    const labelEvery = 1;
    const bitsAlpha = focused ? 1 : 0.7;

    for (let i = 0; i < bits; i++) {
      const bitIndex = bits - i - 1; // internal zero-based
      const x0 = xPositions[i];
      const x1 = xPositions[i + 1];
      const width = x1 - x0;
      const x = x0; // left pixel boundary
      const isSet = (intValue & (1n << BigInt(bitIndex))) !== 0n;

      // Cell with rounded corners
      ctx.save();
      drawRoundedRect(x + 0, BaseLabelsHeight + 0.5, width - 1, cellHeight - 1, 3);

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

      if (labelEvery === 1 || labelNum % labelEvery === 0) {
        ctx.save();
        ctx.globalAlpha = bitsAlpha;
        ctx.fillStyle = isSet ? '#000' : fontColor;
        ctx.font = `${isSet ? 'bold ' : ''}${baseFontSize}px ${fontFamily}`;
        const rotate = labelNum >= 100; // rotate only 3+ digits

        if (rotate) {
          // Use middle baseline while rotated so glyph visually centers
          const prevBaseline = ctx.textBaseline;
          ctx.textBaseline = 'middle';
          ctx.translate(x + width / 2, cellHeight / 2 + BaseLabelsHeight);
          ctx.rotate((-78 * Math.PI) / 180);
          ctx.fillText(String(labelNum), 0, 0);
          ctx.textBaseline = prevBaseline;
        } else {
          // Precise vertical centering via metrics
          const m = ctx.measureText(String(labelNum));
          const ascent = m.actualBoundingBoxAscent || baseFontSize * 0.8;
          const descent = m.actualBoundingBoxDescent || baseFontSize * 0.2;
          const textHeight = ascent + descent;
          const baselineY = (cellHeight - textHeight) / 2 + ascent + BaseLabelsHeight; // position baseline so text block is centered
          ctx.fillText(String(labelNum), x + width / 2 - 1, baselineY + 0.5);
        }

        ctx.restore();
      }
    }

    // Draw custom labels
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
      const x = x0; // left pixel boundary

      // Background
      ctx.save();
      ctx.globalAlpha = labelAlpha;
      ctx.fillStyle = lbl.bgcolor;
      drawRoundedRect(x + 0, 1, width - 1, BaseLabelsHeight - 2, 3);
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
      ctx.fillText(lbl.label, x + width / 2, (BaseLabelsHeight + 1) / 2);
      ctx.restore();
    }
  }, [computeCellMetrics, bits, BaseLabelsHeight, labels, intValue, focused]);

  // Redraw on value / size changes
  useEffect(() => {
    redraw();
  }, [redraw]);

  // Redraw on resize / container width change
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
        // Binary search for interval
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
        // Fallback ratio
        i = Math.min(Math.max(Math.floor((x / rect.width) * bits), 0), bits - 1);
      }

      if (i < 0 || i >= bits) {
        return;
      }

      const bitIndex = bits - i - 1; // leftmost is highest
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
