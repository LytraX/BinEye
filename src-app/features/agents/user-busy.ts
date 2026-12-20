/**
 * Whether the user is in the middle of something an agent's change would disturb: a press held, a
 * drag, a typed text that isn't committed, or a menu, a list or a dialog open. What a tool knows
 * itself, such as the typing the history has open, it says itself (`LiveDocument.busy`)
 */
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { holdsUncommitted } from '@ui/controls/uncommitted';
import { everyWindow } from '@ui/owner-window';

const OPEN =
  '.MuiModal-root, [aria-modal="true"], [role="menu"], [role="listbox"], [role="dialog"], [data-start-error]';

const pressed = new Set<Window>();
const documents = new Set<Document>();

function follow(win: Window): () => void {
  let dragging = false;
  const down = () => void pressed.add(win);
  const drag = () => {
    dragging = true;
    down();
  };
  const up = () => {
    dragging = false;
    pressed.delete(win);
  };
  // A touch that scrolls ends so; a drag and drop that begins does too, and goes on
  const cancel = () => {
    if (!dragging) up();
  };
  // Let go where the page doesn't hear it, such as outside the window
  const move = (event: PointerEvent | DragEvent) => {
    if (!event.buttons) up();
  };
  const heard = [
    ['pointerdown', down],
    ['dragstart', drag],
    ['pointerup', up],
    ['pointercancel', cancel],
    ['dragend', up],
    ['drop', up],
    ['pointermove', move],
  ] as const;
  const { document: doc } = win;
  documents.add(doc);
  for (const [type, fn] of heard) doc.addEventListener(type, fn as EventListener, true);
  return () => {
    pressed.delete(win);
    documents.delete(doc);
    for (const [type, fn] of heard) doc.removeEventListener(type, fn as EventListener, true);
  };
}

/** Ends what goes on as the user does anything */
const HELD = ['pointerdown', 'mousedown', 'click', 'keydown', 'wheel', 'dragover'] as const;

/**
 * Keeps what the user does from the page while it shows another sheet than theirs for a moment:
 * `came` runs at the first of it. Gives what ends that
 */
export function holdUser(came: () => void): () => void {
  const held = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    came();
  };
  const offs = [...documents].map(({ defaultView: win }) => {
    for (const type of HELD) win?.addEventListener(type, held, { capture: true, passive: false });
    return () => {
      for (const type of HELD) win?.removeEventListener(type, held, { capture: true });
    };
  });
  return () => offs.forEach(off => off());
}

let following = false;

/** From when agents may come: a press that began before isn't known */
export function followUser(): void {
  if (following) return;
  following = true;
  everyWindow(follow);
}

/** A select keeps the list it showed once in the page, not displayed */
const isDisplayed = (one: Element): boolean =>
  'checkVisibility' in one ? one.checkVisibility() : getComputedStyle(one).display !== 'none';

const isOpen = (doc: Document): boolean =>
  [...doc.querySelectorAll(OPEN)].some(
    one => !one.closest('[aria-hidden="true"]') && isDisplayed(one)
  );

export const userIsBusy = (): boolean =>
  pressed.size > 0 ||
  holdsUncommitted() ||
  useDialogStore.getState().open ||
  [...documents].some(isOpen);
