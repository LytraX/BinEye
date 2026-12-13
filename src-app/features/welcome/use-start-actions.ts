/**
 * What the start screen's buttons do. Each opens a document in its tool, after the tool's own
 * question when its open document has unsaved changes; the other tool's document isn't touched.
 */
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { TOOL_ROUTES, type Tool } from '@shared/domain/tools';
import { tryLoadDocumentData } from '@shared/tools/words/document-loader';
import { showSnack } from '@shared/ui/snack';
import { toolOfKind, type Example, type ExampleKind } from '@features/examples';
import { openPickedDocument } from '@features/tools/open-document';
import {
  requestBitsMixerOpen,
  unsavedBitsMixerDocument,
} from '@features/tools/bitsmixer/open-request';
import { useDiscardQuestion } from '@features/tools/bitsmixer/use-discard-question';
import { newDocument, openExampleDocument, useViewStateStore } from '@/words/stores';
import { usePrompts } from '@/words/ui/use-prompts';

export function useStartActions() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { askForUnsavedFile } = usePrompts();
  const askBitsMixer = useDiscardQuestion();

  /** True when the tool's open document may be replaced */
  const confirm = async (tool: Tool): Promise<boolean> => {
    switch (tool) {
      case 'words':
        return !useViewStateStore.getState().isUnsaved || (await askForUnsavedFile());
      case 'bitsmixer': {
        const unsaved = unsavedBitsMixerDocument();
        return unsaved === null || (await askBitsMixer(unsaved));
      }
      default:
        return tool satisfies never;
    }
  };

  const startNew = async (kind: ExampleKind) => {
    const tool = toolOfKind(kind);
    if (!(await confirm(tool))) return;
    if (kind === 'bitsmixer') await requestBitsMixerOpen({ new: true });
    else newDocument(kind);
    void navigate(TOOL_ROUTES[tool]);
  };

  const openExample = async (example: Example) => {
    const tool = toolOfKind(example.kind);
    if (!(await confirm(tool))) return;
    try {
      const document = await example.load();
      if (tool === 'bitsmixer') {
        await requestBitsMixerOpen({ example: example.id, document });
      } else {
        const loaded = tryLoadDocumentData({ data: document, showErrorSnack: false });
        if (!loaded.success) throw new Error(loaded.error);
        openExampleDocument(loaded.data);
      }
      void navigate(TOOL_ROUTES[tool]);
    } catch (error) {
      console.error('the example', example.id, error);
      showSnack(t('startScreen.exampleFailed'), { variant: 'error' });
    }
  };

  return { startNew, openExample, openFile: () => openPickedDocument(navigate, confirm) };
}
