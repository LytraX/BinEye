import { useEffect } from 'react';
import { shortcutManager } from '@services/shortcut-manager';

export function useAppKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcutManager.handleKeyDown(e);
    window.addEventListener('keydown', handler);

    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, []);
}
