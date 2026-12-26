/** *Open in Words*: a linked Number's value where it's changed, with its sheet and node in view */
import i18n from 'i18next';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { showSnack } from '@shared/ui/snack';
import { linkedPlace, type LinkedNumberNode } from '@shared/tools/bitsmixer/links/words-link';
import { pageNavigation } from '@features/agents/agent-navigation';
import { openWords } from '@features/tools/open-words';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';
import { openFileFromPath } from '@services/host-open-file';
import { linkAnswer } from '@/bitsmixer/stores/linked-values';

export function useOpenInWords(): (node: LinkedNumberNode) => Promise<void> {
  const confirm = useConfirmReplace();
  return async node => {
    const navigate = pageNavigation();
    const { document } = linkAnswer(node);
    if (!navigate || !document?.read) return;
    if (!document.open) {
      const failure = await openFileFromPath(document.read.path, navigate, {
        confirm: () => confirm('words'),
      });
      if (failure?.kind === 'kept') return;
      if (failure) {
        const said =
          failure.kind === 'parse' ? failure.message : i18n.t('messages.file.open.error');
        return void showSnack(said, { variant: 'error' });
      }
    }
    const words = openWords();
    // Without the node, the sheet it was on
    if (!words?.show(linkedPlace(node.link))) words?.show({ sheet: node.link.sheet });
    void navigate(TOOL_ROUTES.words);
  };
}
