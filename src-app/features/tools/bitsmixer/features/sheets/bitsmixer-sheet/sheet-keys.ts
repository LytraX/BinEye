/** Whose Enter is where the focus is: the sheet's (it opens a chain) or a control's */
import { BUTTONS } from '@features/node-canvas/canvas/selection-keys';
import { isElement } from '@ui/owner-window';

/**
 * The focus is on a control or inside a node (a button, a link, a field's frame left by Escape):
 * Enter is that control's, never the sheet's
 */
export function onControl(target: EventTarget | null): boolean {
  if (!isElement(target)) return false;
  return !!target.closest(
    `${BUTTONS}, [data-node-canvas-node], [data-picker-list-wrap], [data-bm-sheet-tabs]`
  );
}
