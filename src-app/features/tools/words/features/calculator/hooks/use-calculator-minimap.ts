import { useRef, useEffect, useCallback } from 'react';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
import { getNodeDimensions } from '@/words/features/calculator/helpers/connection-helpers';
import { useCalculatorStore } from '@/words/stores/calculator-store';

const MINIMAP_PADDING = 80;
const NODE_CORNER_RADIUS = 2;
const NODE_ALPHA = 0.6;

interface MinimapBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  worldWidth: number;
  worldHeight: number;
}

function getNodeAccentColor(node: CalculatorNode): string {
  let nodeTypeKey: string;

  if (node.type === CalculatorNodeTypes.Number) {
    nodeTypeKey = node.refId ? 'numberReference' : 'numberAtomic';
  } else if (node.type === CalculatorNodeTypes.Operation) {
    nodeTypeKey = 'operationBitwise';
  } else if (node.type === CalculatorNodeTypes.Mapper) {
    nodeTypeKey = 'mapper';
  } else if (node.type === CalculatorNodeTypes.Selector) {
    nodeTypeKey = 'selector';
  } else if (node.type === CalculatorNodeTypes.Monitor) {
    nodeTypeKey = 'monitor';
  } else {
    nodeTypeKey = 'numberAtomic';
  }

  return themeColor(`tools.words.sheets.calculator.nodes.${nodeTypeKey}.accent`);
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface MeasuredNodeDimensions {
  width: number;
  height: number;
  headerHeight?: number;
}

function getEffectiveNodeDimensions(
  node: CalculatorNode,
  measuredDimensions?: Map<string, MeasuredNodeDimensions>
): { width: number; height: number } {
  const measured = measuredDimensions?.get(node.id);
  if (measured && measured.width > 0 && measured.height > 0) {
    return { width: measured.width, height: measured.height };
  }
  const defaults = getNodeDimensions(node);
  return { width: defaults.width, height: defaults.height };
}

function computeBounds(
  nodes: CalculatorNode[],
  measuredDimensions?: Map<string, MeasuredNodeDimensions>
): MinimapBounds | null {
  if (nodes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of nodes) {
    const dims = getEffectiveNodeDimensions(node, measuredDimensions);
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + dims.width);
    maxY = Math.max(maxY, node.y + dims.height);
  }

  minX -= MINIMAP_PADDING;
  minY -= MINIMAP_PADDING;
  maxX += MINIMAP_PADDING;
  maxY += MINIMAP_PADDING;

  return {
    minX,
    minY,
    maxX,
    maxY,
    worldWidth: maxX - minX,
    worldHeight: maxY - minY,
  };
}

export interface UseCalculatorMinimapOptions {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  nodeDimensions: Map<string, MeasuredNodeDimensions>;
  minimapWidth: number;
  minimapHeight: number;
}

export function useCalculatorMinimap({
  canvasRef,
  viewportRef,
  containerRef,
  nodeDimensions,
  minimapWidth,
  minimapHeight,
}: UseCalculatorMinimapOptions) {
  const rafIdRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const didDragRef = useRef(false); // Tracks if a drag just completed (to suppress the trailing click)
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const boundsRef = useRef<MinimapBounds | null>(null);
  const scaleRef = useRef(1);

  // Store current values in refs for event handlers
  const minimapSizeRef = useRef({ width: minimapWidth, height: minimapHeight });
  minimapSizeRef.current = { width: minimapWidth, height: minimapHeight };
  const nodeDimensionsRef = useRef(nodeDimensions);
  nodeDimensionsRef.current = nodeDimensions;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    const container = containerRef.current;
    if (!canvas || !viewport) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { nodes, pan, zoom } = useCalculatorStore.getState();
    const dims = nodeDimensionsRef.current;
    const bounds = computeBounds(nodes, dims);
    boundsRef.current = bounds;

    // Set canvas resolution for crisp rendering
    const dpr = window.devicePixelRatio || 1;
    const cw = minimapSizeRef.current.width;
    const ch = minimapSizeRef.current.height;

    if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) {
      canvas.width = cw * dpr;
      canvas.height = ch * dpr;
      ctx.scale(dpr, dpr);
    }

    ctx.clearRect(0, 0, cw, ch);

    if (!bounds || nodes.length === 0) {
      // Hide viewport when no nodes
      viewport.style.display = 'none';
      return;
    }

    // Compute scale to fit all nodes in minimap
    const scale = Math.min(cw / bounds.worldWidth, ch / bounds.worldHeight);
    scaleRef.current = scale;

    // Center the content in the minimap
    const contentWidth = bounds.worldWidth * scale;
    const contentHeight = bounds.worldHeight * scale;
    const offsetX = (cw - contentWidth) / 2;
    const offsetY = (ch - contentHeight) / 2;

    // Draw each node as a rounded rectangle
    for (const node of nodes) {
      const nodeDims = getEffectiveNodeDimensions(node, dims);
      const x = (node.x - bounds.minX) * scale + offsetX;
      const y = (node.y - bounds.minY) * scale + offsetY;
      const w = nodeDims.width * scale;
      const h = nodeDims.height * scale;

      const accentHex = getNodeAccentColor(node);
      ctx.fillStyle = hexToRgba(accentHex, NODE_ALPHA);

      const r = Math.min(NODE_CORNER_RADIUS, w / 2, h / 2);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    }

    // Update viewport rectangle
    if (container) {
      const containerRect = container.getBoundingClientRect();
      const containerW = containerRect.width;
      const containerH = containerRect.height;

      // World-space visible area
      const worldViewX = -pan.x / zoom;
      const worldViewY = -pan.y / zoom;
      const worldViewW = containerW / zoom;
      const worldViewH = containerH / zoom;

      // Convert to minimap space
      const vx = (worldViewX - bounds.minX) * scale + offsetX;
      const vy = (worldViewY - bounds.minY) * scale + offsetY;
      const vw = worldViewW * scale;
      const vh = worldViewH * scale;

      viewport.style.display = '';
      viewport.style.transform = `translate(${vx}px, ${vy}px)`;
      viewport.style.width = `${vw}px`;
      viewport.style.height = `${vh}px`;
    }
  }, [canvasRef, viewportRef, containerRef]);

  // Schedule a draw via RAF (coalesces multiple calls per frame)
  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      draw();
    });
  }, [draw]);

  // Subscribe to store changes
  useEffect(() => {
    const unsub = useCalculatorStore.subscribe(scheduleDraw);
    // Initial draw
    scheduleDraw();

    return () => {
      unsub();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [scheduleDraw]);

  // Redraw when measured dimensions change
  useEffect(() => {
    scheduleDraw();
  }, [nodeDimensions, scheduleDraw]);

  // Redraw on container resize
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(scheduleDraw);
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, scheduleDraw]);

  // Convert a minimap-local coordinate to world coordinate
  const minimapToWorld = useCallback((mx: number, my: number): { x: number; y: number } | null => {
    const bounds = boundsRef.current;
    if (!bounds) return null;

    const cw = minimapSizeRef.current.width;
    const ch = minimapSizeRef.current.height;
    const scale = scaleRef.current;

    const contentWidth = bounds.worldWidth * scale;
    const contentHeight = bounds.worldHeight * scale;
    const offsetX = (cw - contentWidth) / 2;
    const offsetY = (ch - contentHeight) / 2;

    const worldX = (mx - offsetX) / scale + bounds.minX;
    const worldY = (my - offsetY) / scale + bounds.minY;
    return { x: worldX, y: worldY };
  }, []);

  // Viewport drag handlers
  const handleViewportMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      isDraggingRef.current = true;

      const viewport = viewportRef.current;
      if (!viewport) return;

      const rect = viewport.parentElement?.getBoundingClientRect();
      if (!rect) return;
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // Get current viewport position from transform
      const { pan, zoom } = useCalculatorStore.getState();
      const bounds = boundsRef.current;
      if (!bounds) return;

      const container = containerRef.current;
      if (!container) return;

      const cw = minimapSizeRef.current.width;
      const ch = minimapSizeRef.current.height;
      const scale = scaleRef.current;
      const contentWidth = bounds.worldWidth * scale;
      const contentHeight = bounds.worldHeight * scale;
      const offsetX = (cw - contentWidth) / 2;
      const offsetY = (ch - contentHeight) / 2;

      const vx = (-pan.x / zoom - bounds.minX) * scale + offsetX;
      const vy = (-pan.y / zoom - bounds.minY) * scale + offsetY;

      dragOffsetRef.current = { x: mx - vx, y: my - vy };

      const handleMouseMove = (e: MouseEvent) => {
        if (!isDraggingRef.current) return;

        const mmx = e.clientX - rect.left;
        const mmy = e.clientY - rect.top;

        const newVx = mmx - dragOffsetRef.current.x;
        const newVy = mmy - dragOffsetRef.current.y;

        // Convert minimap position back to world coordinate
        const worldX = (newVx - offsetX) / scale + bounds.minX;
        const worldY = (newVy - offsetY) / scale + bounds.minY;

        // pan = -worldTopLeft * zoom
        const { zoom: currentZoom } = useCalculatorStore.getState();
        useCalculatorStore.getState().setPan({
          x: -worldX * currentZoom,
          y: -worldY * currentZoom,
        });
      };

      const handleMouseUp = () => {
        isDraggingRef.current = false;
        didDragRef.current = true;
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [viewportRef, containerRef]
  );

  // Click on minimap background to center viewport
  const handleMinimapClick = useCallback(
    (e: React.MouseEvent) => {
      // Don't handle if a viewport drag just completed
      // (click fires after mouseup, but isDraggingRef is already false by then)
      if (didDragRef.current) {
        didDragRef.current = false;
        return;
      }

      const minimapEl = e.currentTarget as HTMLElement;
      const rect = minimapEl.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      const world = minimapToWorld(mx, my);
      if (!world) return;

      const container = containerRef.current;
      if (!container) return;

      const { zoom } = useCalculatorStore.getState();
      const containerRect = container.getBoundingClientRect();

      // Center the clicked world point in the viewport
      const newPan = {
        x: -world.x * zoom + containerRect.width / 2,
        y: -world.y * zoom + containerRect.height / 2,
      };

      useCalculatorStore.getState().setPan(newPan);
    },
    [minimapToWorld, containerRef]
  );

  return {
    handleViewportMouseDown,
    handleMinimapClick,
    isDraggingRef,
  };
}
