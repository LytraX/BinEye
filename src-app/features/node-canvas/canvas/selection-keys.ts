/**
 * The keys of a sheet's selection, for every tool on the node canvas: Ctrl+A, Delete, Escape, F2 and
 * Alt+R.
 * A tool adds its own around them (BitsMixer's bypass and chains).
 *
 * Delete takes nodes away, so it asks for more than the others do: the keys must be the canvas's
 * (`keysAreCanvas`), nothing may be open over the sheet and no button of the mouse held. Anywhere
 * else it does nothing, and a control with a Delete of its own keeps it.
 */
import { type RefObject, useEffect } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { shownOnMac } from '@ui/menu/utils';
import { modalOpen } from '@ui/modal-open';
import { isElement } from '@ui/owner-window';
import { popoverOpen } from '@ui/popover/popover';
import { isVSCode } from '@utils/system';
import { isTyping } from '@utils/typing-target';
import { CANVAS_NODE, isSurface, SELECTION_BAR } from './node-surface';

/** What a click focuses that's no field: a button, a link, a menu's item */
export const BUTTONS = 'button, [role="button"], a, [role="menuitem"]';

/**
 * Controls whose own Escape and F2 they are, buttons or not: a sheet tab (its rename), the picker's
 * list (Escape clears its search or closes it)
 */
const OWN_KEYS = '[role="tab"], [data-picker-list-wrap]';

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
  const node = target.closest(CANVAS_NODE);
  return !!node && node !== target;
}

/**
 * A popover or a menu is open (a node's status, its menu, Repeat…, a chip's choices): it takes
 * Enter and Escape for itself
 */
export function popupOpen(): boolean {
  // A closed select keeps its list mounted, hidden: only one shown counts
  return [
    ...document.querySelectorAll(
      '[role="menu"], [role="dialog"], [role="listbox"], [data-bm-popover-keep]'
    ),
  ].some(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
}

/** Anything at all is open over the sheet, those without a role too */
export const sheetCovered = (): boolean =>
  popupOpen() ||
  popoverOpen() ||
  modalOpen() ||
  document.querySelector('[data-drop-add-popover]') !== null;

/** The sheet is on the screen: not behind another sheet or another page */
function isShown(canvas: HTMLElement): boolean {
  return (
    canvas.getClientRects().length > 0 &&
    getComputedStyle(canvas).visibility !== 'hidden' &&
    !canvas.closest('[aria-hidden="true"]')
  );
}

/** Where the user last was in the page, by a press or by the focus */
interface LastPlace {
  /** On the surface of the sheet or of a node (`isSurface`) */
  onCanvas: boolean;
  /** A press is held */
  pressed: boolean;
  /** The last press was on a control on the canvas */
  onControl: boolean;
  /** Ctrl+A selected the nodes, and no press or focus went anywhere since */
  allSelected: boolean;
}

/**
 * Whether a key is pressed on the canvas. The focus alone doesn't tell: a field left by Enter or a
 * tab closed leaves it nowhere, and a control that keeps the focus from moving leaves it where it
 * was, on another node's header button even
 */
function keysAreCanvas(target: EventTarget | null, canvas: HTMLElement, last: LastPlace): boolean {
  if (!isElement(target)) return false;
  if (target === document.body || target === document.documentElement) return last.onCanvas;
  return last.onCanvas && isSurface(target, canvas);
}

/**
 * VS Code acts on Ctrl+A too, whatever the page did with it: a moment later it tells the page to
 * select all its text
 */
function refuseTextSelection(): void {
  const refuse = (e: Event) => e.preventDefault();
  window.addEventListener('selectstart', refuse, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('selectstart', refuse, true), 500);
}

export interface SheetSelection {
  selected: readonly string[];
  clear(): void;
  remove(ids: readonly string[]): void;
  /** Renames the node selected alone, in place; false when it has no name to change */
  rename(): boolean;
  /** Turns the selected reroutes a quarter; false when none is selected */
  turn(): boolean;
}

interface SelectionKeysOptions {
  canvas: RefObject<HTMLElement | null>;
  selection: () => SheetSelection;
  /** Selects every node of the sheet */
  selectAll: () => void;
  /** What is open takes Escape and F2 for itself */
  covered?: () => boolean;
  /** Pressed in a panel beside the canvas whose keys aren't the sheet's: all of them but Ctrl+A */
  elsewhere?: (e: KeyboardEvent) => boolean;
  /** The tool's own keys, asked first and last; true when they took the press */
  before?: (e: KeyboardEvent) => boolean;
  after?: (e: KeyboardEvent) => void;
}

/** `options`: a stable object */
export function useSelectionKeys(options: SelectionKeysOptions): void {
  useEffect(() => {
    const { canvas, selection, selectAll, covered = sheetCovered } = options;
    const { elsewhere, before, after } = options;
    const last: LastPlace = {
      onCanvas: false,
      pressed: false,
      onControl: false,
      allSelected: false,
    };

    // A menu or a dialog is drawn outside the page: a press there says nothing of the place, nor
    // does the focus, but in a field
    const onPress = ({ target }: Event) => {
      last.pressed = true;
      last.onControl = false;
      if (!isElement(target) || target.closest(SELECTION_BAR)) return;
      if (canvas.current?.contains(target)) {
        last.onCanvas = isSurface(target, canvas.current);
        last.onControl = !last.onCanvas;
      } else if (target.closest('main')) last.onCanvas = false;
      else return;
      last.allSelected = false;
    };
    const onFocus = ({ target }: Event) => {
      if (!isElement(target) || !canvas.current) return;
      if (!target.closest('main') && !isTyping(target)) return;
      // A press on a control can give the focus to what is around it: the press says more
      last.onCanvas = isSurface(target, canvas.current) && !(last.pressed && last.onControl);
      last.allSelected = false;
    };
    const onRelease = () => {
      last.pressed = false;
    };

    /** After Ctrl+A the keys are the canvas's: a tab or a button in focus would keep Delete */
    const takeAll = (element: HTMLElement) => {
      selectAll();
      const held = document.activeElement;
      if (held instanceof HTMLElement && !isSurface(held, element)) held.blur();
      last.onCanvas = true;
      last.allSelected = true;
    };

    // A list that Escape closes can be gone before `onKeyDown` asks: whether it was open is seen first
    let wasCovered = false;
    const beforeKeyDown = (e: KeyboardEvent) => {
      wasCovered = isShortcut(e, 'selection.clear') && covered();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target)) return;
      const element = canvas.current;
      if (!element || !isShown(element)) return;
      if (isShortcut(e, 'selection.all')) {
        // The browser would select the text of the whole page, under what is open too
        e.preventDefault();
        if (isVSCode) refuseTextSelection();
        if (!last.pressed && !sheetCovered()) takeAll(element);
        return;
      }
      if (!last.allSelected && elsewhere?.(e)) return;
      if (before?.(e)) return;
      const nodes = selection();
      if (isShortcut(e, 'selection.delete', shownOnMac)) {
        if (nodes.selected.length === 0 || e.repeat || last.pressed) return;
        if (!keysAreCanvas(e.target, element, last) || sheetCovered()) return;
        e.preventDefault();
        nodes.remove(nodes.selected);
      } else if (isShortcut(e, 'reroute.turn')) {
        if (nodes.turn()) e.preventDefault();
      } else if (isShortcut(e, 'selection.clear') && (wasCovered || covered())) {
        // An open popover or menu takes Escape itself
      } else if (isShortcut(e, 'selection.clear') && nodes.selected.length > 0) {
        nodes.clear();
      } else if (isShortcut(e, 'node.rename') && !covered() && !inField(e.target)) {
        if (nodes.rename()) e.preventDefault();
      } else {
        after?.(e);
      }
    };

    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    window.addEventListener('blur', onRelease);
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('keydown', beforeKeyDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('blur', onRelease);
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('keydown', beforeKeyDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [options]);
}
