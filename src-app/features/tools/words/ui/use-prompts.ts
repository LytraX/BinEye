import { useDialogSystem } from '@shared/ui/dialog-system';

export function usePrompts() {
  const { openDialog, closeDialog } = useDialogSystem();

  const askForUnsavedFile = () => {
    return new Promise<boolean>(resolve => {
      openDialog({
        title: 'Unsaved Changes',
        content: 'You have unsaved changes. Do you want to discard them?',
        icon: 'prompt',
        confirmText: 'Discard',
        confirmButtonProps: { color: 'danger' },
        onConfirm: () => (closeDialog(), resolve(true)),
        onCancel: () => resolve(false),
      });
    });
  };

  return { askForUnsavedFile };
}
