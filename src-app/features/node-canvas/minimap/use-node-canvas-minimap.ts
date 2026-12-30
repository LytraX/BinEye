import { useRef, useEffect, useCallback } from 'react';
import { parseRgb } from '@utils/color/parse';
import type { Rect } from '@shared/domain/placement';
import { trackPointer } from '@ui/pointer-session';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { CanvasNode } from '../nodes/types';
import { frameColour } from '@shared/domain/frames';
import type { SheetFrame } from '@shared/format/common/frames';
import { lineOfColour } from '@shared/theme/node-lines';
import { themeCssColor } from '@shared/theme/theme';
import { drawnColor, onThemeMode } from '@ui/theme-mode';
import { drawnFrames, type CanvasFrames } from '../frames/canvas-frames';

const MINIMAP_PADDING = 80;
const NODE_CORNER_RADIUS = 2;
const NODE_ALPHA = 0.6;
/** Fainter than any node */
const FRAME_ALPHA = 0.18;

interface MinimapBounds {
  minX: number;
  minY: number;
  worldWidth: number;
  worldHeight: number;
}

interface MinimapTransform {
  bounds: MinimapBounds;
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** A colour at the minimap's strength; one that can't be read is drawn as it is */
function fill(cssColor: string, alpha: number): string {
  const color = drawnColor(lineOfColour(cssColor));
  const rgb = parseRgb(color);
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})` : color;
}

/** What the minimap draws: the tool's nodes, their estimated sizes and their colours */
export interface MinimapNodes<N extends CanvasNode = CanvasNode> {
  /** The shown sheet's nodes, now */
  getNodes: () => readonly N[];
  /** Calls `listener` when the shown nodes change (another sheet shown, a node added or moved) */
  subscribeNodes: (listener: () => void) => () => void;
  /** A node's size (header included) before it is measured */
  nodeSize: (node: N) => { width: number; height: number };
  /** A node's colour: a theme's, or a plain one as `#rrggbb` */
  nodeColor: (node: N) => string;
  /** The sheet's frames, a faint area each */
  frames?: CanvasFrames;
}

/** Node rectangle in world coordinates: live engine geometry, or estimated before measurement */
function getNodeRect<N extends CanvasNode>(
  engine: NodeCanvasEngine,
  node: N,
  nodeSize: (node: N) => { width: number; height: number }
) {
  const rect = engine.getNodeRect(node.id);
  if (rect) return rect;
  const position = engine.getNodePosition(node.id) ?? node;
  const { width, height } = nodeSize(node);
  return { x: position.x, y: position.y, width, height };
}

function computeBounds<N extends CanvasNode>(
  engine: NodeCanvasEngine,
  nodes: readonly N[],
  nodeSize: (node: N) => { width: number; height: number },
  frames: readonly SheetFrame[]
): MinimapBounds | null {
  if (nodes.length === 0 && frames.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const rects = nodes.map(node => getNodeRect(engine, node, nodeSize));
  for (const rect of [...frames, ...rects]) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }

  minX -= MINIMAP_PADDING;
  minY -= MINIMAP_PADDING;
  maxX += MINIMAP_PADDING;
  maxY += MINIMAP_PADDING;

  return { minX, minY, worldWidth: maxX - minX, worldHeight: maxY - minY };
}

export interface UseNodeCanvasMinimapOptions<N extends CanvasNode = CanvasNode> {
  engine: NodeCanvasEngine;
  nodes: MinimapNodes<N>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  minimapWidth: number;
  minimapHeight: number;
}

export function useNodeCanvasMinimap<N extends CanvasNode>({
  engine,
  nodes: minimapNodes,
  canvasRef,
  viewportRef,
  containerRef,
  minimapWidth,
  minimapHeight,
}: UseNodeCanvasMinimapOptions<N>) {
  const rafIdRef = useRef<number | null>(null);
  const transformRef = useRef<MinimapTransform | null>(null);

  // Store current values in refs for event handlers
  const minimapSizeRef = useRef({ width: minimapWidth, height: minimapHeight });
  minimapSizeRef.current = { width: minimapWidth, height: minimapHeight };
  const nodesRef = useRef(minimapNodes);
  nodesRef.current = minimapNodes;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    const container = containerRef.current;
    if (!canvas || !viewport) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { getNodes, nodeSize, nodeColor, frames: canvasFrames } = nodesRef.current;
    const nodes = getNodes();
    const frames = canvasFrames ? drawnFrames(engine, canvasFrames) : [];
    const bounds = computeBounds(engine, nodes, nodeSize, frames);

    // Set canvas resolution for crisp rendering
    const dpr = window.devicePixelRatio || 1;
    const cw = minimapSizeRef.current.width;
    const ch = minimapSizeRef.current.height;

    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    if (!bounds) {
      transformRef.current = null;
      viewport.style.display = 'none';
      return;
    }

    // Fit all nodes and frames in the minimap, centered
    const scale = Math.min(cw / bounds.worldWidth, ch / bounds.worldHeight);
    const offsetX = (cw - bounds.worldWidth * scale) / 2;
    const offsetY = (ch - bounds.worldHeight * scale) / 2;
    transformRef.current = { bounds, scale, offsetX, offsetY };

    const paint = (rect: Rect, color: string) => {
      const x = (rect.x - bounds.minX) * scale + offsetX;
      const y = (rect.y - bounds.minY) * scale + offsetY;
      const w = rect.width * scale;
      const h = rect.height * scale;

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, Math.min(NODE_CORNER_RADIUS, w / 2, h / 2));
      ctx.fill();
    };
    for (const frame of frames)
      paint(frame, fill(themeCssColor(`nodeCanvas.colours.${frameColour(frame)}`), FRAME_ALPHA));
    for (const node of nodes)
      paint(getNodeRect(engine, node, nodeSize), fill(nodeColor(node), NODE_ALPHA));

    // Visible area rectangle
    if (container) {
      const { x: panX, y: panY, zoom } = engine.getViewport();
      const vx = (-panX / zoom - bounds.minX) * scale + offsetX;
      const vy = (-panY / zoom - bounds.minY) * scale + offsetY;

      viewport.style.display = '';
      viewport.style.transform = `translate(${vx}px, ${vy}px)`;
      viewport.style.width = `${(container.clientWidth / zoom) * scale}px`;
      viewport.style.height = `${(container.clientHeight / zoom) * scale}px`;
    }
  }, [engine, canvasRef, viewportRef, containerRef]);

  // Schedule a draw via RAF (coalesces multiple calls per frame)
  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      draw();
    });
  }, [draw]);

  useEffect(() => {
    // Redraw when the shown sheet's nodes change, or another sheet is shown
    const unsubscribeNodes = nodesRef.current.subscribeNodes(scheduleDraw);
    // The frames' tool tells of a selection too, which changes nothing here
    const { frames } = nodesRef.current;
    let shown = frames?.list();
    const unsubscribeFrames = frames?.subscribe(() => {
      const now = frames.list();
      if (now === shown) return;
      shown = now;
      scheduleDraw();
    });
    const unsubscribeViewport = engine.subscribeViewport(scheduleDraw);
    const unsubscribeLayout = engine.subscribeLayout(scheduleDraw);
    const unsubscribeMode = onThemeMode(scheduleDraw);

    const container = containerRef.current;
    const observer = container ? new ResizeObserver(scheduleDraw) : null;
    if (container) {
      observer?.observe(container);
    }

    scheduleDraw();

    return () => {
      unsubscribeNodes();
      unsubscribeFrames?.();
      unsubscribeViewport();
      unsubscribeLayout();
      unsubscribeMode();
      observer?.disconnect();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [engine, containerRef, scheduleDraw]);

  // Convert a minimap-local coordinate to world coordinate
  const minimapToWorld = useCallback((mx: number, my: number): { x: number; y: number } | null => {
    const transform = transformRef.current;
    if (!transform) return null;
    const { bounds, scale, offsetX, offsetY } = transform;
    return {
      x: (mx - offsetX) / scale + bounds.minX,
      y: (my - offsetY) / scale + bounds.minY,
    };
  }, []);

  // Drag the visible-area rectangle to pan
  const handleViewportMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const transform = transformRef.current;
      const rect = viewportRef.current?.parentElement?.getBoundingClientRect();
      if (!transform || !rect) return;

      // Keep the bounds fixed while dragging so the rectangle tracks the pointer
      const { bounds, scale, offsetX, offsetY } = transform;
      const { x: panX, y: panY, zoom } = engine.getViewport();
      const vx = (-panX / zoom - bounds.minX) * scale + offsetX;
      const vy = (-panY / zoom - bounds.minY) * scale + offsetY;
      const grabX = e.clientX - rect.left - vx;
      const grabY = e.clientY - rect.top - vy;

      trackPointer(
        {
          cursor: { from: { clientX: e.clientX, clientY: e.clientY }, is: 'grabbing' },
          button: e.button,
          onMove(ev) {
            const worldX = (ev.clientX - rect.left - grabX - offsetX) / scale + bounds.minX;
            const worldY = (ev.clientY - rect.top - grabY - offsetY) / scale + bounds.minY;
            const { zoom: currentZoom } = engine.getViewport();
            engine.setViewport({
              x: -worldX * currentZoom,
              y: -worldY * currentZoom,
              zoom: currentZoom,
            });
          },
          onEnd: () => undefined,
        },
        () => undefined
      );
    },
    [engine, viewportRef]
  );

  // Click on minimap background to center the viewport there
  const handleMinimapClick = useCallback(
    (e: React.MouseEvent) => {
      // Of a press on the visible area, or one that moved off it
      if (e.target !== canvasRef.current) return;

      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const world = minimapToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const container = containerRef.current;
      if (!world || !container) return;

      const { zoom } = engine.getViewport();
      engine.setViewport({
        x: -world.x * zoom + container.clientWidth / 2,
        y: -world.y * zoom + container.clientHeight / 2,
        zoom,
      });
    },
    [engine, minimapToWorld, canvasRef, containerRef]
  );

  return {
    handleViewportMouseDown,
    handleMinimapClick,
  };
}
