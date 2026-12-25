/**
 * Space held pans the canvas. Who gets a Space:
 * - a button of the selected nodes' bar keeps it, wherever the pointer is;
 * - typing targets (inputs, text areas, selects, editable text) keep it, and so do open menus and
 *   popups (a menu item, a popover's controls: Space is theirs, wherever the pointer is);
 * - a node's control that Tab gave the focus gets it: the keys press it. After a press of the pointer
 *   Space pans, though the control pressed has the focus;
 * - a control outside the canvas that has the focus (a toolbar button, a panel's tab) gets it
 *   while the pointer is elsewhere: the keys press it, as a browser does;
 * - with the pointer over the canvas, Space pans whatever outside control has the focus, and that
 *   control isn't pressed: its keydown and keyup are stopped before any handler of the page;
 * - anywhere else, Space pans.
 * A pan once started ends on Space's keyup wherever the focus has gone meanwhile.
 */
import { RefObject, useEffect, useRef } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isOpenMenuTrigger } from '@ui/menu/use-menu-trigger';
import { SELECTION_BAR } from './node-surface';
import { isField } from '@utils/typing-target';

/** What a Space on it would press; a row of the operations sidebar adds its node */
const CONTROL =
  'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], ' +
  '[role="menuitemcheckbox"], [role="checkbox"], [role="switch"], [role="radio"], ' +
  '[data-picker-entry]';

/** An open menu or popup over the page */
const POPUP = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

/** A press gives it no focus, so a button of it that has it was reached with the keys */
const onSelectionBar = (target: EventTarget | null) =>
  target instanceof Element && target.closest(SELECTION_BAR) !== null;

export function useSpacePan(
  containerRef: RefObject<HTMLElement | null>,
  onPressedChange: (pressed: boolean) => void
): void {
  const changeRef = useRef(onPressedChange);
  changeRef.current = onPressedChange;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    /** The pointer is over the canvas (its own elements, not a menu or popup drawn over it) */
    let over = false;
    /** Tab moved the focus since the last press of the pointer */
    let byKeys = false;
    /** A pan this Space started: its keyup ends it */
    let panning = false;

    const enter = () => {
      over = true;
    };
    const leave = () => {
      over = false;
    };

    const press = () => {
      byKeys = false;
    };

    const inPopup = (target: EventTarget | null) =>
      target instanceof Element && !container.contains(target) && !!target.closest(POPUP);
    const controlOutside = (target: EventTarget | null) =>
      target instanceof Element && !container.contains(target) && !!target.closest(CONTROL);

    const controlInside = (target: EventTarget | null) =>
      target instanceof Element && container.contains(target) && !!target.closest(CONTROL);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') byKeys = true;
      if (!isShortcut(e, 'canvas.pan')) return;
      if (
        !panning &&
        (isField(e.target) ||
          inPopup(e.target) ||
          isOpenMenuTrigger(e.target) ||
          onSelectionBar(e.target) ||
          (byKeys && controlInside(e.target)))
      )
        return;
      const control = controlOutside(e.target);
      if (control && !panning && !over) return;
      e.preventDefault();
      // The focused control outside never hears it: no handler of the page presses it
      if (control) e.stopPropagation();
      if (!panning) {
        panning = true;
        changeRef.current(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!isShortcut(e, 'canvas.pan') || !panning) return;
      panning = false;
      e.preventDefault();
      if (controlOutside(e.target)) e.stopPropagation();
      changeRef.current(false);
    };

    // A pan left on when the window loses the keys (its keyup never comes)
    const handleBlur = () => {
      if (!panning) return;
      panning = false;
      changeRef.current(false);
    };

    container.addEventListener('pointerover', enter);
    container.addEventListener('pointerleave', leave);
    // Capture: before the focused control's own handlers
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      container.removeEventListener('pointerover', enter);
      container.removeEventListener('pointerleave', leave);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, [containerRef]);
}
