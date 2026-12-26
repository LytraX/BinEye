/**
 * Ctrl+V on a sheet, for every tool on the node canvas: when the paste is the sheet's, and where the
 * pointer is. What it makes of the clipboard is the tool's.
 *
 * It comes as the page's own `paste` event, which brings pictures and files too and asks for no
 * permission.
 */
import { type RefObject, useEffect, useRef } from 'react';
import type { Point } from '@shared/domain/geometry';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isElement } from '@ui/owner-window';
import { isTyping } from '@utils/typing-target';
import { CANVAS_NODE, CONTROL } from './node-surface';
import { BUTTONS, isShown, sheetCovered, takeKeys } from './selection-keys';

/**
 * Controls that only do something when they are pressed. Any other may hold a text or a value (a
 * view, an editor's frame), and a paste there is not for the sheet
 */
const PRESSED_ONLY = [
  BUTTONS,
  '[role="tab"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"]',
  'label, summary, input, [data-picker-list-wrap] *',
].join(', ');

/** Whether a paste is the sheet's with the user at `place`, by the focus or the last press */
function leavesPaste(place: Element | null, canvas: HTMLElement): boolean {
  if (isTyping(place)) return false;
  const control = place?.closest(`${CONTROL}, ${CANVAS_NODE}`);
  return !control || control.contains(canvas) || control.matches(`${CANVAS_NODE}, ${PRESSED_ONLY}`);
}

/**
 * `onPaste` gets what is on the clipboard and the pointer's place in the window, null when it isn't
 * over the sheet; it says whether it took it. A stable function
 */
export function useSheetPaste(
  canvas: RefObject<HTMLElement | null>,
  onPaste: (data: DataTransfer, at: Point | null) => boolean
): void {
  const pointer = useRef<Point | null>(null);
  useEffect(() => {
    /** Where the user last was: not every press moves the focus, nor is it always after one */
    let last: Element | null = null;
    let pressed = false;

    const onPress = ({ target }: Event) => {
      pressed = true;
      // A menu's item or a dialog's button is gone with it, and says nothing of the place
      if (isElement(target) && target.closest('main')) last = target;
    };
    // On Linux the middle button's release pastes too, what is selected elsewhere: it isn't Ctrl+V,
    // and it ends a pan. The paste comes in the release's own task
    const onRelease = (e: Event) => {
      if (e instanceof MouseEvent && e.button === 1) setTimeout(() => (pressed = false));
      else pressed = false;
    };
    const onFocus = ({ target }: Event) => {
      if (!isElement(target) || !(target.closest('main') || isTyping(target))) return;
      // A press on what can't take the focus gives it to what is around it: the press says more
      if (!pressed || !last || !target.contains(last)) last = target;
    };
    const onMove = ({ clientX: x, clientY: y }: PointerEvent) => {
      pointer.current = { x, y };
    };
    const onLeave = () => {
      pointer.current = null;
    };

    const isSheets = (): boolean => {
      const element = canvas.current;
      if (!element || pressed || !isShown(element) || sheetCovered()) return false;
      const focused = document.activeElement;
      return (
        !isTyping(focused) &&
        leavesPaste(last?.isConnected && !isTyping(last) ? last : focused, element)
      );
    };
    // The key held down would paste thirty times a second
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat && isShortcut(e, 'sheet.paste') && isSheets()) e.preventDefault();
    };
    // WebKit has a Paste command away from a field only where this is refused
    const onBeforePaste = (e: Event) => {
      if (!isTyping(e.target) && isSheets()) e.preventDefault();
    };
    const paste = (e: ClipboardEvent) => {
      const { clipboardData } = e;
      const element = canvas.current;
      if (e.defaultPrevented || !clipboardData || !element) return;
      if (isTyping(e.target) || !isSheets()) return;
      const at = pointer.current;
      const over = at && document.elementFromPoint(at.x, at.y);
      if (!onPaste(clipboardData, over && element.contains(over) ? at : null)) return;
      e.preventDefault();
      // Delete takes away what was just pasted
      takeKeys(element);
    };

    const root = document.documentElement;
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    window.addEventListener('blur', onRelease);
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('pointermove', onMove, true);
    root.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforepaste', onBeforePaste);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('blur', onRelease);
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('pointermove', onMove, true);
      root.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforepaste', onBeforePaste);
      window.removeEventListener('paste', paste);
    };
  }, [canvas, onPaste]);
}
