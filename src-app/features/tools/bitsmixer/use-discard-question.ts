/**
 * BitsMixer's question before its open document's changes are left behind. Apart from the tool's
 * chunk: the start screen asks it too.
 */
import { useTranslation } from 'react-i18next';
import { ask } from '@shared/ui/dialog-system/ask';

/** Asks about the document of that name; true to go on without its changes */
export function useDiscardQuestion(): (name: string) => Promise<boolean> {
  const { t } = useTranslation();
  return async name =>
    (await ask({
      title: t('tools.bitsmixer.document.discardTitle'),
      content: t('tools.bitsmixer.document.discard', { name }),
      icon: 'prompt',
      buttons: [{ label: t('ui.discard'), value: true, color: 'danger' }],
      cancel: t('ui.cancel'),
    })) === true;
}
