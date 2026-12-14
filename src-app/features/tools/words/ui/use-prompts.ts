import { useTranslation } from 'react-i18next';
import { ask } from '@shared/ui/dialog-system/ask';

export function usePrompts() {
  const { t } = useTranslation();

  /** True to go on without the open document's changes */
  const askForUnsavedFile = async () =>
    (await ask({
      title: 'Unsaved Changes',
      content: 'You have unsaved changes. Do you want to discard them?',
      icon: 'prompt',
      buttons: [{ label: t('ui.discard'), value: true, color: 'danger' }],
      cancel: t('ui.cancel'),
    })) === true;

  return { askForUnsavedFile };
}
