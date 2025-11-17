import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/blocks';
import { Point } from '@shared/tools/words/domain/sheet';

// Helper to find optimal position within viewport, avoiding overlaps
export function findOptimalPosition(
  existingNodes: CalculatorNode[],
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
  const endX = viewportBounds.right - nodeWidth - padding;
  const endY = viewportBounds.bottom - nodeHeight - padding;

  // Try positions in a grid pattern from top-left to bottom-right
  for (let y = startY; y <= endY; y += gridSize) {
    for (let x = startX; x <= endX; x += gridSize) {
      // Check if this position overlaps with existing nodes
      let hasOverlap = false;

      for (const node of existingNodes) {
        // Approximate node dimensions (slightly larger to account for actual rendered size)
        const existingWidth = node.type === CalculatorNodeTypes.Number ? 220 : 200;
        const existingHeight = node.type === CalculatorNodeTypes.Number ? 120 : 100;

        // Check if rectangles overlap (with margin)
        if (
          x < node.x + existingWidth + margin &&
          x + nodeWidth + margin > node.x &&
          y < node.y + existingHeight + margin &&
          y + nodeHeight + margin > node.y
        ) {
          hasOverlap = true;
          break;
        }
      }

      if (!hasOverlap) {
        return { x, y }; // Found a non-overlapping position!
      }
    }
  }

  // If no non-overlapping position found, place at top-left (viewport is crowded)
  return { x: startX, y: startY };
}

/**
 * Helper to find optimal position for a new node within the current viewport
 * @param nodeWidth Width of the node to be added
 * @param nodeHeight Height of the node to be added
 * @returns Position {x, y} or null if container not found
 */
export function getOptimalNodePosition(
  nodeWidth: number,
  nodeHeight: number,
  nodes: CalculatorNode[],
  pan: Point,
  zoom: number
): { x: number; y: number } | null {
  // Get container dimensions to calculate viewport
  const container = document.querySelector('[data-calculator-container="true"]');
  if (!container) return null;

  const rect = container.getBoundingClientRect();

  // Calculate viewport bounds in canvas coordinates
  const viewportBounds = {
    left: (0 - pan.x) / zoom,
    top: (0 - pan.y) / zoom,
    right: (rect.width - pan.x) / zoom,
    bottom: (rect.height - pan.y) / zoom,
  };

  return findOptimalPosition(nodes, viewportBounds, nodeWidth, nodeHeight);
}
