import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Point } from '@shared/tools/words/domain/sheet';
import { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { nodeMinSize } from '@/words/features/calculator/node-types/registry';
import { findFreePosition } from '@features/node-canvas/placement/placement';

/**
 * Find a position for a new node within the visible area, avoiding existing nodes (using their
 * measured sizes from the engine; an unmeasured node's kind's `view.minSize`). The search is
 * `findFreePosition` (placement.ts).
 * @param nodeWidth Expected width of the node to be added (its kind's `view.minSize`)
 * @param nodeHeight Expected height of the node to be added
 * @returns Position {x, y} or null if the canvas isn't mounted
 */
export function getOptimalNodePosition(
  engine: NodeCanvasEngine,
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
    node => engine.getNodeRect(node.id) ?? { x: node.x, y: node.y, ...nodeMinSize(node) }
  );

  return findFreePosition({ width: nodeWidth, height: nodeHeight }, existingRects, viewportBounds);
}
