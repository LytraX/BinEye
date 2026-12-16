/**
 * What the start screen's buttons do. Each opens a document in its tool, after the tool's own
 * question when its open document has unsaved changes; the other tool's document isn't touched.
 * The screen stays in use while an example's document is read: only what was pressed last opens,
 * and nothing once the screen was left. In VS Code an example opens in an editor of its own.
 */
import { useEffect, useRef } from 'react';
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
import { serializeDocument } from '@shared/format/words';
import { openExampleInEditor } from '@services/vscode/documentation';
import { isVSCode } from '@utils/system';
import { newDocument, openExampleDocument, useViewStateStore } from '@/words/stores';
import { usePrompts } from '@/words/ui/use-prompts';

function readWords(data: unknown) {
  const loaded = tryLoadDocumentData({ data, showErrorSnack: false });
  if (!loaded.success) throw new Error(loaded.error);
  return loaded.data;
}

export function useStartActions() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { askForUnsavedFile } = usePrompts();
  const askBitsMixer = useDiscardQuestion();

  const turn = useRef(0);
  useEffect(
    () => () => {
      turn.current++;
    },
    []
  );
  /** Starts an action; what it returns says whether the action is still the last one */
  const begin = () => {
    const mine = ++turn.current;
    return () => turn.current === mine;
  };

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
    const isLast = begin();
    if (!(await confirm(tool))) return;
    if (kind === 'bitsmixer') await requestBitsMixerOpen({ new: true });
    else newDocument(kind);
    if (isLast()) void navigate(TOOL_ROUTES[tool]);
  };

  const openExample = async (example: Pick<Example, 'id' | 'kind' | 'load'>) => {
    const tool = toolOfKind(example.kind);
    const isLast = begin();
    try {
      const document = await example.load();
      if (!isLast()) return;
      if (isVSCode) {
        const text = tool === 'words' ? serializeDocument(readWords(document)) : undefined;
        openExampleInEditor(tool, text ?? JSON.stringify(document));
        return;
      }
      // Asked once it's here: the open document can change while it's read
      if (!(await confirm(tool))) return;
      if (tool === 'bitsmixer') await requestBitsMixerOpen({ example: example.id, document });
      else openExampleDocument(readWords(document));
      if (isLast()) void navigate(TOOL_ROUTES[tool]);
    } catch (error) {
      if (!isLast()) return;
      console.error('the example', example.id, error);
      showSnack(t('startScreen.exampleFailed'), { variant: 'error' });
    }
  };

  return {
    startNew,
    openExample,
    openFile: () => (begin(), openPickedDocument(navigate, confirm)),
  };
}
