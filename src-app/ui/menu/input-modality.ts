/**
 * Whether the last input was a key or a pointer: a menu opened from the keyboard (Shift+F10, the
 * menu key, Enter on a button) takes the focus on its first item; one opened by the pointer leaves
 * the focus where it is, as menus always have.
 */
let lastWasKey = false;

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => (lastWasKey = true), true);
  window.addEventListener('pointerdown', () => (lastWasKey = false), true);
}

export function lastInputWasKey(): boolean {
  return lastWasKey;
}
