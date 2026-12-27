/**
 * Ctrl+C, X, V and D on a sheet, for every tool on the node canvas: when they are the sheet's, and
 * where the pointer is. What is copied and what a paste makes of the clipboard is the tool's.
 *
 * All but Ctrl+D come as the page's own `copy`, `cut` and `paste` events, which have pictures and
 * files too and ask for no permission.
 */
import { type RefObject, useEffect, useRef } from 'react';
import type { Point } from '@shared/domain/geometry';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isElement } from '@ui/owner-window';
import { isTyping } from '@utils/typing-target';
import { putCopied } from './copied-content';
import type { CopyingSheet } from './copy-nodes';
import { CANVAS_NODE, CONTROL, PART_SELECTED } from './node-surface';
import { followPasteCommand, type Taken } from './paste-command';
import { BUTTONS, isShown, KEYS_TAKEN, sheetCovered, takeKeys } from './selection-keys';

/**
 * Controls that only do something when they are pressed. Any other may hold a text or a value (a
 * view, an editor's frame), and a paste there is not for the sheet
 */
const PRESSED_ONLY = [
  BUTTONS,
  '[role="tab"], [role="option"], [role="checkbox"], [role="switch"], [role="radio"]',
  'label, summary, input, [data-picker-list-wrap] *',
].join(', ');

const MODIFIERS = ['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'];

/**
 * Whether a paste is the sheet's with the user at `place`, by the focus or the last press. With
 * nodes selected it is in a view too: a press in a node's view selects the node
 */
function leavesPaste(place: Element | null, canvas: HTMLElement, isSelected: boolean): boolean {
  if (isTyping(place)) return false;
  if (isSelected) return true;
  const control = place?.closest(`${CONTROL}, ${CANVAS_NODE}`);
  return !control || control.contains(canvas) || control.matches(`${CANVAS_NODE}, ${PRESSED_ONLY}`);
}

/**
 * `onPaste` gets what is on the clipboard and the pointer's place in the window, null when it isn't
 * over the sheet; it says whether it took it. `current` tells one sheet from another, for a paste that
 * comes after its command. All stable
 */
export function useSheetClipboard(
  canvas: RefObject<HTMLElement | null>,
  onPaste: (data: DataTransfer, at: Point | null) => Taken,
  current: () => unknown,
  copying?: CopyingSheet
): void {
  const pointer = useRef<Point | null>(null);
  useEffect(() => {
    /** Where the user last was: not every press moves the focus, nor is it always after one */
    let last: Element | null = null;
    let pressed = false;
    /** What had the focus last, and whether the window lost it and nothing was done in it since */
    let held: Element | null = null;
    let away = false;

    const onPress = ({ target }: Event) => {
      pressed = true;
      away = false;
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
      // The window is back, and gives it back where it was: more than once, in some
      const back = away && target === held;
      held = target;
      if (back) return;
      // A press on what can't take the focus gives it to what is around it: the press says more
      if (!pressed || !last || !target.contains(last)) last = target;
    };
    const onWindowBlur = () => {
      pressed = false;
      away = true;
    };
    const onKeysTaken = () => {
      last = canvas.current;
    };
    const onMove = ({ clientX: x, clientY: y }: PointerEvent) => {
      pointer.current = { x, y };
    };
    const onLeave = () => {
      pointer.current = null;
    };

    /**
     * A press on a node or a port leaves the focus where it was, in the list's search even, and what
     * comes next is for the sheet all the same
     */
    const fieldLeft = (field: Element, element: HTMLElement): boolean =>
      !element.contains(field) && !!last?.isConnected && element.contains(last);
    const isInField = (element: HTMLElement): boolean => {
      const focused = document.activeElement;
      return !!focused && isTyping(focused) && !fieldLeft(focused, element);
    };
    const place = () => (last?.isConnected && !isTyping(last) ? last : document.activeElement);
    const isSheets = (): boolean => {
      const element = canvas.current;
      if (!element || pressed || !isShown(element) || sheetCovered()) return false;
      return !isInField(element) && leavesPaste(place(), element, !!copying?.any());
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const { target, key } = e;
      if (!MODIFIERS.includes(key)) away = false;
      if (isShortcut(e, 'sheet.paste')) {
        // The key held down would paste thirty times a second
        if (e.repeat && isSheets()) e.preventDefault();
      } else if (isShortcut(e, 'selection.duplicate')) {
        const element = canvas.current;
        if (!copying?.any() || !element || !isShown(element) || isInField(element)) return;
        // A browser's bookmark otherwise, also where nothing can be duplicated now
        e.preventDefault();
        if (e.repeat || !isSheets()) return;
        const ids = copying.selected('duplicate');
        if (ids.length) copying.duplicate(ids);
      } else if (isElement(target) && isTyping(target) && !MODIFIERS.includes(key)) last = target;
    };
    const take = (data: DataTransfer, at: Point | null): Taken => {
      const element = canvas.current;
      const taken = !!element && onPaste(data, at);
      // Delete takes away what was just pasted
      if (taken) takeKeys(element);
      return taken;
    };
    /** A paste command's own paste is the sheet's wherever the user is, and goes where it said */
    const command = followPasteCommand({ canvas: () => canvas.current, paste: take, current });
    // WebKit has a Paste command away from a field only where this is refused
    const onBeforePaste = (e: Event) => {
      if (command.isCommands(e.target) || isSheets()) e.preventDefault();
    };
    const paste = (e: ClipboardEvent) => {
      const { clipboardData } = e;
      const element = canvas.current;
      if (e.defaultPrevented || !clipboardData || !element) return;
      if (command.answer(e, clipboardData)) return e.preventDefault();
      if (!isSheets()) return;
      const at = pointer.current;
      const over = at && document.elementFromPoint(at.x, at.y);
      if (take(clipboardData, over && element.contains(over) ? at : null)) e.preventDefault();
    };

    /**
     * A text selected in a view, or anywhere on the page, is what the user copies. One in a field that
     * was left isn't, which a press that starts a drag leaves selected: a `Range` that is collapsed
     */
    const isNodes = () =>
      document.getSelection()?.isCollapsed !== false &&
      !place()?.closest(PART_SELECTED) &&
      isSheets();
    const onBeforeCopy = (e: Event) => {
      if (copying && isNodes()) e.preventDefault();
    };
    const onCopy = (e: ClipboardEvent) => {
      if (!copying || e.defaultPrevented || !e.clipboardData || !isNodes()) return;
      const how = e.type === 'cut' ? 'cut' : 'copy';
      const ids = copying.selected(how);
      if (!ids.length) return;
      putCopied(e.clipboardData, copying.copy(ids), ids.length);
      e.preventDefault();
      if (how === 'cut') copying.remove(ids);
    };

    const surface = canvas.current;
    surface?.addEventListener(KEYS_TAKEN, onKeysTaken);
    const root = document.documentElement;
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('pointermove', onMove, true);
    root.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('beforepaste', onBeforePaste);
    window.addEventListener('paste', paste);
    window.addEventListener('beforecopy', onBeforeCopy);
    window.addEventListener('beforecut', onBeforeCopy);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCopy);
    return () => {
      command.stop();
      surface?.removeEventListener(KEYS_TAKEN, onKeysTaken);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('pointermove', onMove, true);
      root.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('beforepaste', onBeforePaste);
      window.removeEventListener('paste', paste);
      window.removeEventListener('beforecopy', onBeforeCopy);
      window.removeEventListener('beforecut', onBeforeCopy);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCopy);
    };
  }, [canvas, onPaste, current, copying]);
}
