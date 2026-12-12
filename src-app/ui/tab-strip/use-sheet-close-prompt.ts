import { useTranslation } from 'react-i18next';
import { useDialogSystem } from '@shared/ui/dialog-system';

export function useSheetClosePrompt() {
  const { t } = useTranslation();
  const { openDialog, closeDialog } = useDialogSystem();

  return (content: string, proceed: () => void) => {
    openDialog({
      title: t('ui.sheetTabs.closeTitle'),
      content,
      icon: 'prompt',
      confirmText: t('ui.close'),
      confirmButtonProps: { color: 'danger' },
      showCancel: true,
      onConfirm: () => {
        closeDialog();
        proceed();
      },
    });
  };
}
