import { memo, useEffect, useRef } from 'react';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@/words/features/calculator/export/canvas-export';
import styles from './color-circle.module.scss';

/** Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. */
export function drawColorCircle(
  ctx: DrawingContext,
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  ctx.clearRect(0, 0, width, height);

  const circleRadius = width * 0.3;
  const circles = [
    {
      x: width * 0.03 + circleRadius,
      y: height * 0.095 + circleRadius,
      r,
      g: 0,
      b: 0,
    },
    {
      x: width * 0.97 - circleRadius,
      y: height * 0.095 + circleRadius,
      r: 0,
      g,
      b: 0,
    },
    {
      x: width * 0.5,
      y: height - circleRadius,
      r: 0,
      g: 0,
      b,
    },
  ];

  circles.forEach(circle => {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = `rgb(${circle.r}, ${circle.g}, ${circle.b})`;
    ctx.beginPath();
    ctx.arc(circle.x, circle.y, circleRadius, 0, 2 * Math.PI);
    ctx.fill();
  });

  if (a < 255) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - a / 255})`;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = 'rgba(0, 0, 0, 1)';
  ctx.beginPath();
  ctx.arc(width * 0.5, height * 0.5, width * 0.5, 0, 2 * Math.PI);
  ctx.fill();
}

// --- React Component ---

interface ColorCircleCanvasProps {
  width: number;
  height: number;
  r: number;
  g: number;
  b: number;
  a: number;
  /** A CPU-backed canvas, not a composited layer of its own (pages with many circles) */
  cpuBacked?: boolean;
}

function ColorCircleComponent({
  width,
  height,
  r,
  g,
  b,
  a,
  cpuBacked = false,
}: ColorCircleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasScale = useCanvasScale();

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx =
      canvas &&
      prepareCanvas(canvas, width, height, canvasScale, {
        willReadFrequently: cpuBacked,
      });
    if (ctx) {
      drawColorCircle(ctx, width, height, r, g, b, a);
      registerCanvasExport(canvas, svg => drawColorCircle(svg, width, height, r, g, b, a));
    }
  }, [width, height, canvasScale, r, g, b, a, cpuBacked]);

  return (
    <div
      className={styles.container}
      data-export="checkerboard"
      style={
        {
          '--color-circle-width': `${width}px`,
          '--color-circle-height': `${height}px`,
        } as React.CSSProperties
      }
    >
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}

export const ColorCircle = memo(ColorCircleComponent);
