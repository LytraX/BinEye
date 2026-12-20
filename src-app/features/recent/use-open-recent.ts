/** Opens a recent document as the app's Open does: the tool's question first, the same errors */
import { useNavigate } from 'react-router';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { showSnack } from '@shared/ui/snack';
import { baseName } from '@shared/utils/path';
import { kindOfPath } from '@features/tools/bitsmixer/open-request';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';
import { openFileFromPath } from '@services/host-open-file';
import { approveRecent, isMissing, lookForRecent, removeRecent } from './recent-documents';
import type { RecentDocument } from './recent-list';

async function offerToTakeOut(document: RecentDocument): Promise<void> {
  const yes = await ask({
    title: i18n.t('ui.recent.goneTitle', { name: baseName(document.path) }),
    content: i18n.t('ui.recent.goneText', { path: document.path }),
    icon: 'warning',
    buttons: [{ label: i18n.t('ui.recent.takeOut'), value: true }],
    cancel: i18n.t('ui.recent.keepIt'),
  });
  if (yes) removeRecent(document);
}

export function useOpenRecent(): (document: RecentDocument) => Promise<void> {
  const navigate = useNavigate();
  const confirm = useConfirmReplace();

  return async document => {
    const { path } = document;
    try {
      // Looked at again: it may be back, or gone since the row was shown
      await lookForRecent([document]);
      if (isMissing(document)) return await offerToTakeOut(document);
      await approveRecent(document);
      const tool = (await kindOfPath(path)) === 'bitsmixer' ? 'bitsmixer' : 'words';
      if (!(await confirm(tool))) return;
      const failure = await openFileFromPath(path, navigate, { asked: true });
      if (!failure) return;
      showSnack(failure.kind === 'parse' ? failure.message : i18n.t('messages.file.open.error'), {
        variant: 'error',
      });
    } catch (error) {
      console.error('a recent document', error);
      showSnack(i18n.t('messages.file.open.error'), { variant: 'error' });
    }
  };
}
