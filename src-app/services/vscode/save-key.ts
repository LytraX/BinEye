/**
 * Save's key in VS Code, which saves by the keys that reach the window. An editor that keeps its keys
 * from the canvas would keep this one from VS Code too, so it goes on whoever stops it, and what is
 * being typed is committed before. Elsewhere Save's button takes the key (`ui/file-toolbar/use-save-key.ts`)
 */
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { commitTypedInPlace } from '@ui/controls/uncommitted';
import { everyWindow, isHTMLElement } from '@ui/owner-window';

export function letSaveKeyThrough(): () => void {
  const pressed = (event: KeyboardEvent) => {
    if (!isShortcut(event, 'document.save')) return;
    event.stopPropagation = () => undefined;
    commitTypedInPlace(isHTMLElement(event.target) ? event.target : null);
  };
  return everyWindow(win => {
    win.addEventListener('keydown', pressed, true);
    return () => win.removeEventListener('keydown', pressed, true);
  });
}
