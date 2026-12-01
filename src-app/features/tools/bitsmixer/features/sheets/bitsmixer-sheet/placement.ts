/**
 * Where a new node goes: a click in the picker puts it in a free spot of the visible area
 * (`findFreePosition`, the node canvas library's placement); a drag puts it where it's dropped.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { findFreePosition } from '@features/node-canvas/placement/placement';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';

/** A free spot in the visible area for a new node, in world coordinates */
export function freeSpot(
  engine: NodeCanvasEngine,
  nodes: readonly BmUiNode[],
  node: NewNode
): { x: number; y: number } {
  const rect = engine.getContainerRect();
  const { x, y, zoom } = engine.getViewport();
  const width = rect?.width ?? 1200;
  const height = rect?.height ?? 800;
  const visible = {
    left: -x / zoom,
    top: -y / zoom,
    right: (width - x) / zoom,
    bottom: (height - y) / zoom,
  };
  const existing = nodes.map(
    n => engine.getNodeRect(n.id) ?? { x: n.x, y: n.y, ...estimatedSize(n) }
  );
  return findFreePosition(estimatedSize(node), existing, visible);
}
