import React, { useRef, useCallback } from 'react';
import { useNodeCanvasEngine } from '../engine/engine-context';
import type { CanvasNode } from '../nodes/types';
import { MinimapNodes, useNodeCanvasMinimap } from './use-node-canvas-minimap';
import styles from './minimap.module.scss';

const MINIMAP_WIDTH = 200;
const MINIMAP_HEIGHT = 150;

interface NodeCanvasMinimapProps<N extends CanvasNode> {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** The nodes it draws; keep the object stable (module level or memoized) */
  nodes: MinimapNodes<N>;
}

/** The overview in the canvas's corner: every node, the visible area; click or drag it to pan */
export function NodeCanvasMinimap<N extends CanvasNode>({
  containerRef,
  nodes,
}: NodeCanvasMinimapProps<N>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const engine = useNodeCanvasEngine();

  const { handleViewportMouseDown, handleMinimapClick } = useNodeCanvasMinimap({
    engine,
    nodes,
    canvasRef,
    viewportRef,
    containerRef,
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
