import type { Tool } from '@shared/domain/tools';
import { unsavedBitsMixerDocument } from '@features/tools/bitsmixer/open-request';
import { useDiscardQuestion } from '@features/tools/bitsmixer/use-discard-question';
import { useViewStateStore } from '@/words/stores';
import { usePrompts } from '@/words/ui/use-prompts';

/** Asks about a tool's open document when it has unsaved changes; true when it may be replaced */
export function useConfirmReplace(): (tool: Tool) => Promise<boolean> {
  const { askForUnsavedFile } = usePrompts();
  const askBitsMixer = useDiscardQuestion();

  return async tool => {
    switch (tool) {
      case 'words':
        // Read at click time: the last render can be older than the store
        return !useViewStateStore.getState().isUnsaved || (await askForUnsavedFile());
      case 'bitsmixer': {
        const unsaved = unsavedBitsMixerDocument();
        return unsaved === null || (await askBitsMixer(unsaved));
      }
      default:
        return tool satisfies never;
    }
  };
}
