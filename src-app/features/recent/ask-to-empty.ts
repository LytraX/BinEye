/** The question before the list of recent documents is emptied: nothing brings it back */
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { clearRecent, freshRecentList, keepRecent } from './recent-documents';

const askFirst = (title: string, content: string, label: string) =>
  ask({
    title,
    content,
    icon: 'warning',
    buttons: [{ label, value: true, color: 'danger' }],
    cancel: i18n.t('ui.recent.keepList'),
  });

export async function askToClear(): Promise<void> {
  if (
    await askFirst(
      i18n.t('ui.recent.clearTitle'),
      i18n.t('ui.recent.clearText'),
      i18n.t('ui.recent.clearYes')
    )
  )
    clearRecent();
}

/** Settings' switch: off empties the list, so it asks where there is something in it */
export async function switchRecent(keep: boolean): Promise<void> {
  const loses = !keep && freshRecentList().documents.length > 0;
  if (
    loses &&
    !(await askFirst(
      i18n.t('ui.recent.offTitle'),
      i18n.t('ui.recent.offText'),
      i18n.t('ui.recent.offYes')
    ))
  )
    return;
  keepRecent(keep);
}
