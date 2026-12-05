/**
 * A new node put where a wire's end is (drop-to-add, *Show in sidebar*): roughly at first, then
 * with its landing port on the exact point once the node is measured, the sheet's copy of its
 * place following in the same step.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { finishHistoryPlacement } from '@/bitsmixer/stores/history';
import { useSheetStore, type NewNode } from '@/bitsmixer/stores/sheet-store';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';

/** Where a new node from the popover goes before its landing port is put on the point (the
 * node's top-left a little up and left of it, as the picker's drag holds it) */
export function roughAt(node: NewNode, at: { x: number; y: number }): { x: number; y: number } {
  const size = estimatedSize(node);
  return {
    x: Math.round(at.x - Math.min(40, size.width / 2)),
    y: Math.round(at.y - Math.min(12, size.height / 2)),
  };
}

/**
 * `placeNodeWithPortAt` moves the node the instant its landing port is known — for a new node,
 * at its first measurement. The store's copy must follow at the same step, or the document would
 * keep the rough position. This listens for that one node until the place has happened.
 */
export function keepStoreInStepWithEngine(engine: NodeCanvasEngine, id: string) {
  const { loads } = useSheetStore.getState();
  const sync = () => {
    const st = useSheetStore.getState();
    if (st.loads !== loads) return;
    const n = st.nodes.find(x => x.id === id);
    if (!n) return;
    const p = engine.getNodePosition(id);
    if (!p) return;
    if (Math.round(p.x) !== n.x || Math.round(p.y) !== n.y) {
      finishHistoryPlacement(id, () => st.moveNode(id, Math.round(p.x), Math.round(p.y)));
    }
  };
  if (!engine.alignPending(id)) {
    sync();
    return;
  }
  const off = engine.subscribeLayout(() => {
    if (engine.alignPending(id)) return;
    sync();
    off();
  });
}
