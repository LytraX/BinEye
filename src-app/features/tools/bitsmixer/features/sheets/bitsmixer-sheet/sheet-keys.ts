/**
 * Whose the sheet's keys are where the focus is: the sheet's (Enter opens, Escape goes up, F2
 * renames) or a control's or a field's (`useSelectionKeys`)
 */
import { isElement, isHTMLElement } from '@ui/owner-window';

/** What a click focuses that's no field: a button, a link, a menu's item */
const BUTTONS = 'button, [role="button"], a, [role="menuitem"]';

/**
 * The focus is on a control or inside a node (a button, a link, a field's frame left by Escape):
 * Enter is that control's, never the sheet's
 */
export function onControl(target: EventTarget | null): boolean {
  if (!isElement(target)) return false;
  return !!target.closest(
    `${BUTTONS}, [data-node-canvas-node], [data-bm-picker-list-wrap], [data-bm-sheet-tabs]`
  );
}

/**
 * Controls whose own Escape and F2 they are, buttons or not: a sheet tab (its rename), the picker's
 * list (Escape clears its search or closes it)
 */
const OWN_KEYS = '[role="tab"], [data-bm-picker-list-wrap]';

/**
 * The focus is in a field (typed into, or its frame left by Escape inside a node) or on a control
 * with keys of its own (`OWN_KEYS`): Escape and F2 are that one's. A button, a link or a node
 * itself never keeps them: a click there leaves Escape going up and F2 renaming
 */
export function inField(target: EventTarget | null): boolean {
  if (isTyping(target)) return true;
  if (!isElement(target)) return false;
  if (target.closest(OWN_KEYS)) return true;
  if (target.closest(BUTTONS)) return false;
  const node = target.closest('[data-node-canvas-node]');
  return !!node && node !== target;
}

/** Typing in a field: the sheet's own keys leave it alone */
export function isTyping(target: EventTarget | null): boolean {
  if (!isHTMLElement(target)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}
