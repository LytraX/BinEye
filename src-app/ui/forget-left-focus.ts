/**
 * VS Code runs the editing keys (Ctrl+C, X, V, A, Z and Y) and its Edit menu as commands of its own.
 * When nothing in the page has the focus, it first gives it back to the element that had it last, and
 * the command acts on that one: a click on the sheet, and Ctrl+V goes into the field typed in before.
 *
 * It keeps that element until another one has the focus, and can't be told that there is none. So for
 * a moment one has it that is then gone from the page: at the place that was pressed, as Tab goes on
 * from there. The page itself is as if nothing had happened: nothing has the focus, and none of its
 * listeners hears of that element.
 */
import { isElement } from '@ui/owner-window';

const OWN_EVENTS = ['focus', 'blur', 'focusout'];

/** Whether the selection, or the caret alone, is in the field: the page sees it at the field's place */
function isSelectedIn(field: Element, { anchorNode, anchorOffset }: Selection): boolean {
  return field.contains(anchorNode) || anchorNode?.childNodes[anchorOffset] === field;
}

/** To be called before anything else in the page listens to the focus */
export function forgetLeftFocus(win: Window): () => void {
  const doc = win.document;
  const passing = doc.createElement('span');
  passing.tabIndex = -1;
  passing.style.position = 'fixed';

  /** What VS Code gives the focus back to */
  let had: Element | null = null;
  /** The last press since then */
  let pressed: Element | null = null;
  let isHeld = false;

  /** Whether the focus was there: an element that isn't drawn takes none */
  const pass = (put: () => void): boolean => {
    put();
    passing.focus({ preventScroll: true });
    const isTaken = doc.activeElement === passing;
    passing.remove();
    return isTaken;
  };
  const forget = () => {
    const { activeElement, body } = doc;
    if (!had?.isConnected || activeElement !== body) return;
    const left = had;
    const selection = doc.getSelection();
    const isSelected = selection && isSelectedIn(left, selection);
    const places = [() => left.after(passing), () => body.append(passing)];
    if (pressed !== body && body.contains(pressed)) {
      const at = pressed?.closest('svg') ?? pressed;
      places.unshift(() => at?.before(passing));
    }
    places.some(pass);
    // The commands act on the selection too, which a press that starts a drag leaves in the field
    if (isSelected) selection.removeAllRanges();
    had = null;
  };

  const focusIn = (e: Event) => {
    if (e.target === win) return;
    if (e.target === passing) {
      // VS Code listens on the window, and asks the document what has the focus
      e.stopImmediatePropagation();
      win.dispatchEvent(new Event('focusin'));
      return;
    }
    had = isElement(e.target) ? e.target : null;
    if (!isHeld) pressed = null;
  };
  const hush = (e: Event) => {
    if (e.target === passing) e.stopImmediatePropagation();
  };
  const press = ({ target }: Event) => {
    isHeld = true;
    pressed = isElement(target) ? target : null;
  };
  const release = () => {
    isHeld = false;
    forget();
  };
  // A field can be left without a press, by Enter
  const key = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && !isHeld) forget();
  };

  for (const type of OWN_EVENTS) win.addEventListener(type, hush, true);
  win.addEventListener('focusin', focusIn, true);
  win.addEventListener('pointerdown', press, true);
  win.addEventListener('pointerup', release, true);
  win.addEventListener('pointercancel', release, true);
  win.addEventListener('keydown', key, true);
  return () => {
    for (const type of OWN_EVENTS) win.removeEventListener(type, hush, true);
    win.removeEventListener('focusin', focusIn, true);
    win.removeEventListener('pointerdown', press, true);
    win.removeEventListener('pointerup', release, true);
    win.removeEventListener('pointercancel', release, true);
    win.removeEventListener('keydown', key, true);
  };
}
