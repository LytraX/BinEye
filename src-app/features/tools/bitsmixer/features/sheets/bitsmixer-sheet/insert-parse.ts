/**
 * A bytes or text wire dropped on a Tree view (task 120 fix 1): the Tree view takes parsed data, so
 * the drop puts Parse JSON between them, already wired, where it overlaps nothing: to the Tree
 * view's left at its top's height when that's free, else the nearest free spot around it, in view
 * when there's room there.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { PortRef } from '@features/node-canvas/graph/edges';
import { findFreeNear } from '@features/node-canvas/placement/placement';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { MONITOR_IN } from '@/bitsmixer/stores/types';
import { estimatedSize } from './placement';

export const PARSE_JSON = 'parse.json.parse';
/** The room between the inserted node and the Tree view */
const GAP = 60;

/** Inserts Parse JSON between `from` and the Tree view `tree`; its id, or null when it couldn't */
export function insertParseJson(
  engine: Pick<NodeCanvasEngine, 'getNodeRect' | 'getContainerRect' | 'getViewport'>,
  from: PortRef,
  tree: string
): string | null {
  const store = useSheetStore.getState();
  const target = store.nodes.find(n => n.id === tree);
  if (target?.kind !== 'monitor.tree') return null;
  const rectOf = (id: string) => {
    const n = useSheetStore.getState().nodes.find(x => x.id === id);
    return engine.getNodeRect(id) ?? (n ? { x: n.x, y: n.y, ...estimatedSize(n) } : null);
  };
  const size = estimatedSize({ kind: 'op', op: PARSE_JSON });
  const treeRect = rectOf(tree) ?? { x: target.x, y: target.y, width: 0, height: 0 };
  const existing = store.nodes.flatMap(n => rectOf(n.id) ?? []);
  // In the visible area when there's room there
  const rect = engine.getContainerRect();
  const { x, y, zoom } = engine.getViewport();
  const within = rect
    ? {
        left: -x / zoom,
        top: -y / zoom,
        right: (rect.width - x) / zoom,
        bottom: (rect.height - y) / zoom,
      }
    : undefined;
  const at = findFreeNear(
    size,
    existing,
    { x: Math.round(treeRect.x - size.width - GAP), y: Math.round(treeRect.y) },
    { within }
  );
  const id = store.addNode({ kind: 'op', op: PARSE_JSON }, at);
  const s = useSheetStore.getState();
  if (
    !s.connect(from, { node: id, port: 'in' }) ||
    !s.connect({ node: id, port: 'out' }, { node: tree, port: MONITOR_IN })
  ) {
    s.removeNode(id);
    return null;
  }
  return id;
}
