/**
 * Ctrl+A never selects the interface's text: not in the page, not under or in what is open over it,
 * and not in a window of its own (the monitor sidebar's). A field keeps its own, and so does a page
 * of text to read (the help). It's refused here, before anything sees the key, as a menu or a dialog
 * lets no key out. What does something else with Ctrl+A (the sheet, a Text view) gets it all the same.
 */
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { everyWindow } from '@ui/owner-window';
import { isTyping } from '@utils/typing-target';
import { isVSCode } from '@utils/system';

const TEXT_PAGE = '[data-page-scroller] article';

/**
 * VS Code acts on Ctrl+A too, whatever the page did with it: a moment later it tells the page to
 * select all its text
 */
function refuseSelection(win: Window): void {
  const refuse = (e: Event) => e.preventDefault();
  win.addEventListener('selectstart', refuse, { capture: true, once: true });
  setTimeout(() => win.removeEventListener('selectstart', refuse, true), 500);
}

export function noTextSelectAll(): () => void {
  return everyWindow(win => {
    const key = (e: KeyboardEvent) => {
      if (!isShortcut(e, 'selection.all') || isTyping(e.target)) return;
      if (win.document.querySelector(TEXT_PAGE)) return;
      e.preventDefault();
      if (isVSCode) refuseSelection(win);
    };
    win.addEventListener('keydown', key, true);
    return () => win.removeEventListener('keydown', key, true);
  });
}
