/**
 * A new node put where a wire's end is (drop-to-add, *Show in sidebar*): roughly at first, then
 * with its landing port on the exact point once the node is measured, the sheet's copy of its
 * place following in the same step (node-canvas/canvas/drop-place.ts).
 */
import { heldCorner } from '@features/node-canvas/canvas/drop-place';
import { finishHistoryPlacement } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';

/** Where a new node from the popover goes before its landing port is put on the point (the
 * node's top-left a little up and left of it, as the picker's drag holds it) */
export function roughAt(node: NewNode, at: { x: number; y: number }): { x: number; y: number } {
  return heldCorner(at, estimatedSize(node));
}

/** Gives the sheet's node its exact place, as part of the step that added it */
export function followPlace(id: string): (at: { x: number; y: number }) => void {
  const { loads } = useSheetStore.getState();
  return at => {
    const st = useSheetStore.getState();
    if (st.loads !== loads) return;
    const n = st.nodes.find(x => x.id === id);
    if (n && (at.x !== n.x || at.y !== n.y)) {
      finishHistoryPlacement(id, () => st.moveNode(id, at.x, at.y));
    }
  };
}
