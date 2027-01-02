/**
 * The app's one dialog, in the window it is asked in (UI.md, "Drawn in another window"): the page's,
 * or one the page draws into
 */
import { useEffect } from 'react';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { OwnerWindowProvider } from './owner-window';
import { WindowStyles } from './window-portal/window-styles';

export function AppDialog() {
  const win = useDialogStore(s => s.window) ?? window;
  useEffect(() => {
    if (win === window) return;
    // With its window gone nobody can answer it
    const gone = () => {
      const { window: of, onClose, closeDialog } = useDialogStore.getState();
      if (of !== win) return;
      onClose?.();
      closeDialog();
    };
    win.addEventListener('pagehide', gone);
    return () => win.removeEventListener('pagehide', gone);
  }, [win]);
  return (
    <OwnerWindowProvider value={win}>
      <WindowStyles win={win}>
        <DialogSystem />
      </WindowStyles>
    </OwnerWindowProvider>
  );
}
