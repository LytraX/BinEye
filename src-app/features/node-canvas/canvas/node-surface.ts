/**
 * What a press on the canvas lands on: a control, which does something of its own with it, or the
 * surface of the sheet and of its nodes. Delete is the sheet's only after a press on the surface.
 */

export const CANVAS = '[data-node-canvas-container]';
export const CANVAS_NODE = '[data-node-canvas-node]';
/** A frame: its title's bar and its edges take the pointer, what is inside it goes through */
export const CANVAS_FRAME = '[data-node-canvas-frame]';

/** The mark of a control that no tag, role or tab stop tells: `<span data-node-control onClick…>` */
const CONTROL_MARK = '[data-node-control]';

const BUTTON = 'button, a, [role="button"]';
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const POPUP = '[role="dialog"], [role="menu"], [role="listbox"]';

/**
 * An element that reacts to a press. `node-surface.test.ts` reads every component and fails for one
 * that takes a press and isn't found by this
 */
export const CONTROL = [
  CONTROL_MARK,
  BUTTON,
  FIELD,
  POPUP,
  'label, summary, [tabindex], [draggable="true"]',
  ...['application', 'checkbox', 'combobox', 'menuitem', 'option', 'radio', 'slider'].map(
    role => `[role="${role}"]`
  ),
  ...['spinbutton', 'switch', 'tab', 'textbox', 'tree', 'treeitem'].map(role => `[role="${role}"]`),
].join(', ');

/** The selected nodes' bar: a press on it is about the selection, wherever the user was */
export const SELECTION_BAR = '[data-selection-bar]';

/**
 * A notice over the canvas with a button in it. A press on it leaves the selection: without the
 * selection's bar the notice moves, and the button would be gone from under the pointer at the release
 */
export const CANVAS_NOTICE = '[data-canvas-notice]';

/** On a view while a part of its value is selected in it: that part is what the user would copy */
export const PART_SELECTED = '[data-part-selected]';

/** A node's ×: Space never presses it */
export const REMOVES = '[data-header-action="close"]';

/** A node's header: its buttons are the node's own, unlike those in its body */
export const HEADER = '[data-node-header]';

/**
 * What drags a node, and so what a drag of the selection starts on: its header, or a Reroute's dot,
 * without the buttons, ports and handles on them
 */
export function onGrip(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const grip = target.closest(`${HEADER}, [data-junction]`);
  const control = target.closest(`${CONTROL}, [data-point-id]`);
  return grip !== null && !(control && grip.contains(control));
}

/** The element is the canvas's or a node's own: not a control in a node's body or on the sheet */
export function isSurface(element: Element, canvas: HTMLElement): boolean {
  if (!canvas.contains(element)) return false;
  const control = element.closest(`${CONTROL}, ${CANVAS_NODE}`);
  if (!control || control === canvas || !canvas.contains(control)) return true;
  if (control.matches(CANVAS_NODE)) return true;
  return control.matches(BUTTON) && !!control.closest(HEADER) && !control.closest(POPUP);
}
