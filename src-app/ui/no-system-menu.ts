/**
 * The system's own menu on a right click, in the desktop app: a webview's holds *Reload*, which
 * starts the page again and with it every sheet's undo history. It comes only where it has *Copy*
 * or *Paste* to give: in a field that takes text and on selected text
 */
import { everyWindow } from '@ui/owner-window';
import { isTyping } from '@utils/typing-target';

/** Whether a place in the window lies on what is selected there */
function onSelection(win: Window, x: number, y: number): boolean {
  const selection = win.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const rects = Array.from(selection.getRangeAt(0).getClientRects());
  return rects.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

export function noSystemMenu(): () => void {
  return everyWindow(win => {
    const refuse = (e: MouseEvent) => {
      if (!isTyping(e.target) && !onSelection(win, e.clientX, e.clientY)) e.preventDefault();
    };
    win.addEventListener('contextmenu', refuse);
    return () => win.removeEventListener('contextmenu', refuse);
  });
}
