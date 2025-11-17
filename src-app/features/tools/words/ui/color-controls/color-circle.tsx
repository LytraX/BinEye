import { memo, useCallback, useEffect, useRef } from 'react';
import styles from './color-circle.module.scss';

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
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

      const width = ctx.canvas.width;
      const height = ctx.canvas.height;

      // Use the exact percentages from your CSS positioning
      const circleRadius = width * 0.3; // Increase radius to 30%
      const circles = [
        {
          x: width * 0.03 + circleRadius, // Red: left side
          y: height * 0.095 + circleRadius, // Red: top side
          r,
          g: 0,
          b: 0,
        },
        {
          x: width * 0.97 - circleRadius, // Green: right side
          y: height * 0.095 + circleRadius, // Green: top side
          r: 0,
          g,
          b: 0,
        },
        {
          x: width * 0.5, // Blue: center
          y: height - circleRadius, // Blue: bottom side
          r: 0,
          g: 0,
          b,
        },
      ];

      // Draw each circle as a solid opaque color (no individual alpha)
      circles.forEach(circle => {
        // Use screen/lighter blend mode for additive color mixing
        ctx.globalCompositeOperation = 'lighter';

        // Draw solid opaque circle with current RGB values
        ctx.fillStyle = `rgb(${circle.r}, ${circle.g}, ${circle.b})`;
        ctx.beginPath();
        ctx.arc(circle.x, circle.y, circleRadius, 0, 2 * Math.PI);
        ctx.fill();
      });

      // Apply global alpha to the entire result
      if (a < 255) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = `rgba(0, 0, 0, ${1 - a / 255})`;
        ctx.fillRect(0, 0, width, height);
      }

      // Create circular mask - larger radius to not clip the circles
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0, 0, 0, 1)';
      ctx.beginPath();
      ctx.arc(width * 0.5, height * 0.5, width * 0.5, 0, 2 * Math.PI); // Full radius
      ctx.fill();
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
