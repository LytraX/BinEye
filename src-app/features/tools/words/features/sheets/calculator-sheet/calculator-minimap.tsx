import React, { useRef, useCallback } from 'react';
import { useNodeDimensions } from '@/words/features/calculator/contexts/node-dimensions-context';
import { useCalculatorMinimap } from '@/words/features/calculator/hooks/use-calculator-minimap';
import styles from './calculator-sheet.module.scss';

const MINIMAP_WIDTH = 200;
const MINIMAP_HEIGHT = 150;

interface CalculatorMinimapProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export function CalculatorMinimap({ containerRef }: CalculatorMinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const { dimensions } = useNodeDimensions();

  const { handleViewportMouseDown, handleMinimapClick } = useCalculatorMinimap({
    canvasRef,
    viewportRef,
    containerRef,
    nodeDimensions: dimensions,
    minimapWidth: MINIMAP_WIDTH,
    minimapHeight: MINIMAP_HEIGHT,
  });

  // Prevent mousedown from bubbling to the calculator container (would trigger panning)
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return (
    <div
      className={styles.minimap}
      style={{ width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}
      onClick={handleMinimapClick}
      onMouseDown={handleMouseDown}
    >
      <canvas
        ref={canvasRef}
        className={styles.minimapCanvas}
        style={{ width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}
      />
      <div
        ref={viewportRef}
        className={styles.minimapViewport}
        onMouseDown={handleViewportMouseDown}
      />
    </div>
  );
}
