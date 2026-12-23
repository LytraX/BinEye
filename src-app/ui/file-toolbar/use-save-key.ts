/** Save's key: what the row's Save button does, with what is being typed */
import { useEffect, useRef } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { commitTyped } from '@ui/controls/uncommitted';
import { modalOpen } from '@ui/modal-open';
import { everyWindow, isHTMLElement } from '@ui/owner-window';
import { isCppBackend } from '@utils/system';

export interface SaveKey {
  onClick: () => void;
  disabled?: boolean;
  /** Commits what the tool holds back for a moment after typing */
  settle?: () => void;
  /** The tool's own other window, open: it shows the same document, so the key saves it from there too */
  itsWindow?: Window | null;
}

export function useSaveKey(save: SaveKey): void {
  const { itsWindow } = save;
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!isShortcut(event, 'document.save')) return;
      // Also with nothing to save: a browser would save the page
      event.preventDefault();
      if (event.repeat || modalOpen()) return;
      const field = isHTMLElement(event.target) ? event.target : null;
      commitTyped(field);
      latest.current.settle?.();
      // What was typed can be the first change, which the row knows of once it's drawn again
      setTimeout(() => {
        if (field?.isConnected && field.ownerDocument.activeElement === field.ownerDocument.body)
          field.focus({ preventScroll: true });
        if (!latest.current.disabled && !modalOpen()) latest.current.onClick();
      });
    };
    return everyWindow(win => {
      // A browser opens its file picker only in the window that was pressed in, and Save's is the
      // page's
      if (win !== window && !(win === itsWindow && isCppBackend)) return;
      // Capturing: many editors keep their keys from the page
      win.addEventListener('keydown', press, true);
      return () => win.removeEventListener('keydown', press, true);
    });
  }, [itsWindow]);
}
