import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Point } from '@shared/tools/words/domain/sheet';
import { CalculatorEngine } from '@/words/features/calculator/engine/calculator-engine';
import { getNodeDimensions } from '@/words/features/calculator/helpers/connection-helpers';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Approximate rendered sizes (header included) of nodes that haven't been rendered yet, used to
 * place new nodes without overlapping existing ones
 */
export const NEW_NODE_SIZES = {
  number: { width: 200, height: 150 },
  operator: { width: 360, height: 150 },
  mapper: { width: 360, height: 160 },
  selector: { width: 280, height: 260 },
  monitor: { width: 350, height: 280 },
} as const;

// Helper to find optimal position within viewport, avoiding overlaps
export function findOptimalPosition(
  existingRects: Rect[],
  viewportBounds: { left: number; top: number; right: number; bottom: number },
  nodeWidth = 200,
  nodeHeight = 100
): { x: number; y: number } {
  const margin = 20; // Minimum margin between nodes
  const padding = 30; // Padding from viewport edges
  const gridSize = 40; // Grid spacing for position attempts

  // Start from top-left and scan left-to-right, top-to-bottom
  const startX = viewportBounds.left + padding;
  const startY = viewportBounds.top + padding;
  const endX = Math.max(startX, viewportBounds.right - nodeWidth - padding);
  // When the visible area is full, keep scanning below it: past the lowest node a row is free
  const contentBottom = Math.max(startY, ...existingRects.map(rect => rect.y + rect.height));
  const endY = Math.max(viewportBounds.bottom - nodeHeight - padding, contentBottom + margin);

  // Try positions in a grid pattern from top-left to bottom-right
  for (let y = startY; y <= endY; y += gridSize) {
    for (let x = startX; x <= endX; x += gridSize) {
      // Check if rectangles overlap (with margin)
      const hasOverlap = existingRects.some(
        rect =>
          x < rect.x + rect.width + margin &&
          x + nodeWidth + margin > rect.x &&
          y < rect.y + rect.height + margin &&
          y + nodeHeight + margin > rect.y
      );

      if (!hasOverlap) {
        return { x, y }; // Found a non-overlapping position!
      }
    }
  }

  // Unreachable in practice (rows below the content are free); keep a defined result
  return { x: startX, y: contentBottom + margin };
}

/**
 * Find a position for a new node within the visible area, avoiding existing nodes (using their
 * measured sizes from the engine)
 * @param nodeWidth Expected width of the node to be added (see NEW_NODE_SIZES)
 * @param nodeHeight Expected height of the node to be added
 * @returns Position {x, y} or null if the canvas isn't mounted
 */
export function getOptimalNodePosition(
  engine: CalculatorEngine,
  nodes: CalculatorNode[],
  nodeWidth: number,
  nodeHeight: number
): Point | null {
  const rect = engine.getContainerRect();
  if (!rect) return null;

  // Visible area in world coordinates
  const { x, y, zoom } = engine.getViewport();
  const viewportBounds = {
    left: -x / zoom,
    top: -y / zoom,
    right: (rect.width - x) / zoom,
    bottom: (rect.height - y) / zoom,
  };

  const existingRects = nodes.map(
    node => engine.getNodeRect(node.id) ?? { x: node.x, y: node.y, ...getNodeDimensions(node) }
  );

  return findOptimalPosition(existingRects, viewportBounds, nodeWidth, nodeHeight);
}
