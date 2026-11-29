/**
 * Where a new node goes: a click in the picker puts it in a free spot of the visible area
 * (`findFreePosition`, the node canvas library's placement); a drag puts it where it's dropped.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { findFreePosition } from '@features/node-canvas/placement/placement';
import { JUNCTION_SIZE } from '@features/node-canvas/nodes/junction';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  HEX_MONITOR_DEFAULT_SIZE,
  TEXT_MONITOR_DEFAULT_SIZE,
  TREE_MONITOR_DEFAULT_SIZE,
  ENTROPY_MONITOR_DEFAULT_SIZE,
  CHECK_MONITOR_DEFAULT_SIZE,
} from '../../../stores/node-sizes';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';

/** A node's size before it is measured */
export function estimatedSize(node: BmUiNode | NewNode): { width: number; height: number } {
  switch (node.kind) {
    case 'op':
    case 'chain':
    case 'chainInput':
    case 'chainOutput':
      return { width: 300, height: 170 };
    case 'file':
      return { width: 300, height: 130 };
    case 'input':
      return { width: 300, height: 150 };
    case 'input.number':
      return { width: 300, height: 110 };
    case 'input.list':
      return { width: 300, height: 220 };
    case 'opaque':
      return { width: 220, height: 80 };
    case 'reroute':
      return { width: JUNCTION_SIZE, height: JUNCTION_SIZE };
    case 'monitor.text':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: TEXT_MONITOR_DEFAULT_SIZE.width, height: TEXT_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.entropy':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: ENTROPY_MONITOR_DEFAULT_SIZE.width,
            height: ENTROPY_MONITOR_DEFAULT_SIZE.height + 24,
          };
    case 'monitor.hex':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: HEX_MONITOR_DEFAULT_SIZE.width, height: HEX_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.tree':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : { width: TREE_MONITOR_DEFAULT_SIZE.width, height: TREE_MONITOR_DEFAULT_SIZE.height + 24 };
    case 'monitor.check':
      return 'width' in node
        ? { width: node.width, height: node.height + 24 }
        : {
            width: CHECK_MONITOR_DEFAULT_SIZE.width,
            height: CHECK_MONITOR_DEFAULT_SIZE.height + 24,
          };
  }
}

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
