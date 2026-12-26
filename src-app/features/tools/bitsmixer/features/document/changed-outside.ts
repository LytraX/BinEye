import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';

export type ChangedAnswer = 'replace' | 'saveAs' | null;

/** A Save over a file that another program has replaced: what becomes of that file; null for *Cancel* */
export const askAboutChanged = (name: string): Promise<ChangedAnswer> =>
  ask<'replace' | 'saveAs'>({
    title: i18n.t('tools.bitsmixer.document.changedOutside.title'),
    content: i18n.t('tools.bitsmixer.document.changedOutside.text', { name }),
    icon: 'warning',
    buttons: [
      {
        label: i18n.t('tools.bitsmixer.document.changedOutside.replace'),
        value: 'replace',
        color: 'danger',
      },
      { label: i18n.t('tools.bitsmixer.document.changedOutside.saveAs'), value: 'saveAs' },
    ],
    cancel: i18n.t('ui.cancel'),
  });
