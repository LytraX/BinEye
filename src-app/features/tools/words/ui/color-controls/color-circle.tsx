import { memo, useCallback, useEffect, useRef } from 'react';
import type { DrawingContext } from '@utils/graphics/draw-context';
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
}

function ColorCircleComponent({ width, height, r, g, b, a }: ColorCircleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintCircle = useCallback(
    (ctx: CanvasRenderingContext2D, r: number, g: number, b: number, a: number) => {
      drawColorCircle(ctx, ctx.canvas.width, ctx.canvas.height, r, g, b, a);
    },
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');

      if (ctx) {
        paintCircle(ctx, r, g, b, a);
      }
    }
  }, [paintCircle, r, g, b, a]);

  return (
    <div
      className={styles.container}
      style={
        {
          '--color-circle-width': `${width}px`,
          '--color-circle-height': `${height}px`,
        } as React.CSSProperties
      }
    >
      <canvas ref={canvasRef} className={styles.canvas} width={width} height={height} />
    </div>
  );
}

export const ColorCircle = memo(ColorCircleComponent);
