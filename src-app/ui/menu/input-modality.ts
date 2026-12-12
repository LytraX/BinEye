/**
 * Whether the last input was a key or a pointer: a menu opened from the keyboard (Shift+F10, the
 * menu key, Enter on a button) takes the focus on its first item; one opened by the pointer leaves
 * the focus where it is, as menus always have. Every window the app draws in counts.
 */
import { everyWindow } from '@ui/owner-window';

let lastWasKey = false;

const key = () => (lastWasKey = true);
const pointer = () => (lastWasKey = false);

if (typeof window !== 'undefined') {
  everyWindow(win => {
    win.addEventListener('keydown', key, true);
    win.addEventListener('pointerdown', pointer, true);
    return () => {
      win.removeEventListener('keydown', key, true);
      win.removeEventListener('pointerdown', pointer, true);
    };
  });
}

export function lastInputWasKey(): boolean {
  return lastWasKey;
}
