/**
 * BitsMixer's question before its open document's changes are left behind. Apart from the tool's
 * chunk: the start screen asks it too.
 */
import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';

/** Asks about the document of that name; true to go on without its changes */
export function useDiscardQuestion(): (name: string) => Promise<boolean> {
  const { openDialog, closeDialog } = useDialogSystem();
  const { t } = useTranslation();
  return name =>
    new Promise<boolean>(resolve => {
      openDialog({
        title: t('tools.bitsmixer.document.discardTitle'),
        content: t('tools.bitsmixer.document.discard', { name }),
        icon: 'prompt',
        confirmText: t('ui.discard', { defaultValue: 'Discard' }),
        confirmButtonProps: { color: 'danger' },
        onConfirm: () => (closeDialog(), resolve(true)),
        onCancel: () => resolve(false),
      });
    });
}
