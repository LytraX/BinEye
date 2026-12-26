import { useTranslation } from 'react-i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { UNTITLED } from '@/words/stores/sheet-actions';
import { useViewStateStore } from '@/words/stores/view-state-store';

export function usePrompts() {
  const { t } = useTranslation();

  /** True to go on without the open document's changes */
  const askForUnsavedFile = async () =>
    (await ask({
      title: t('messages.file.unsaved.title'),
      content: t('messages.file.unsaved.text', {
        name: useViewStateStore.getState().file?.name ?? UNTITLED.name,
      }),
      icon: 'prompt',
      buttons: [{ label: t('ui.discard'), value: true, color: 'danger' }],
      cancel: t('ui.cancel'),
    })) === true;

  return { askForUnsavedFile };
}
