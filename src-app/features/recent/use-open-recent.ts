/** Opens a recent document as the app's Open does: the tool's question first, the same errors */
import { useNavigate } from 'react-router';
import i18n from 'i18next';
import type { DesktopBindings } from '@shared/host/bindings';
import { ask } from '@shared/ui/dialog-system/ask';
import { showSnack } from '@shared/ui/snack';
import { kindOfPath } from '@features/tools/bitsmixer/open-request';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';
import { openFileFromPath } from '@services/host-open-file';
import { folderOf } from '@utils/dialog-folders';
import { isSandboxed } from '@utils/system';
import { approveRecent, lookToOpen, removeRecent } from './recent-documents';
import type { RecentDocument } from './recent-list';

const couldNotOpen = () => void showSnack(i18n.t('messages.file.open.error'), { variant: 'error' });

async function offerToTakeOut(document: RecentDocument): Promise<void> {
  const yes = await ask({
    title: i18n.t('ui.recent.goneTitle'),
    content: i18n.t('ui.recent.goneText', { path: document.path }),
    icon: 'warning',
    buttons: [{ label: i18n.t('ui.recent.takeOut'), value: true }],
    cancel: i18n.t('ui.recent.cancel'),
  });
  if (yes) removeRecent(document);
}

/**
 * In a sandbox a document that was double-clicked is the app's until the user signs out: it is
 * most likely still there, and picking it gives it back
 */
async function offerToPick(document: RecentDocument): Promise<string | null> {
  const { path } = document;
  const answer = await ask({
    title: i18n.t('ui.recent.pickTitle'),
    content: i18n.t('ui.recent.pickText', { path }),
    icon: 'warning',
    buttons: [
      { label: i18n.t('ui.recent.pick'), value: 'pick' },
      { label: i18n.t('ui.recent.takeOut'), value: 'takeOut' },
    ],
    cancel: i18n.t('ui.recent.cancel'),
  });
  if (answer === 'takeOut') removeRecent(document);
  if (answer !== 'pick') return null;
  const { showOpenDialog } = window as Partial<DesktopBindings>;
  const picked = await showOpenDialog?.('BinEye Files', '*.bineye', folderOf(path));
  return (picked?.success && picked.path) || null;
}

export function useOpenRecent(): (document: RecentDocument) => Promise<void> {
  const navigate = useNavigate();
  const confirm = useConfirmReplace();

  return async document => {
    let path: string | null = document.path;
    try {
      // Looked at again: it may be back, or gone since the row was shown
      const found = await lookToOpen(document);
      if (found === 'missing') {
        if (!isSandboxed) return await offerToTakeOut(document);
        path = await offerToPick(document);
        if (!path) return;
      } else {
        if (!found) return couldNotOpen();
        await approveRecent(document);
      }
      const tool = (await kindOfPath(path)) === 'bitsmixer' ? 'bitsmixer' : 'words';
      if (!(await confirm(tool))) return;
      const failure = await openFileFromPath(path, navigate, { asked: true });
      if (!failure) return;
      if (failure.kind === 'parse') showSnack(failure.message, { variant: 'error' });
      else couldNotOpen();
    } catch (error) {
      console.error('a recent document', error);
      couldNotOpen();
    }
  };
}
