import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { fileSystem, FileSystemAdapter } from '@utils/filesystem';
import { serializeDocument } from '@shared/format/words';
import { showSnack } from '@shared/ui/snack';
import {
  closeDocument,
  historySnapshot,
  markSaved,
  newDocument,
  useDocumentFile,
  useDocumentStore,
  useIsUnsaved,
  useViewStateStore,
} from '@/words/stores';
import { BINEYE_FILE_FILTER, openPickedDocument } from '@features/tools/open-document';
import { usePrompts } from '@/words/ui/use-prompts';

export function useMainToolbarHandler() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isUnsaved = useIsUnsaved();
  const documentFile = useDocumentFile();
  const { askForUnsavedFile } = usePrompts();

  const handleNewPress = async () => {
    // Read at click time: the last render can be older than the store
    if (useViewStateStore.getState().isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    newDocument();
  };

  const handleOpenPress = async () => {
    // Read at click time: the last render can be older than the store
    if (useViewStateStore.getState().isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    await openPickedDocument(navigate);
  };

  const doSaveFile = async (askForFile = false) => {
    try {
      const documentFile = useViewStateStore.getState().file;
      const content = historySnapshot();
      const fileData = serializeDocument(useDocumentStore.getState().getDocument());
      const file = await fileSystem.saveFile(
        fileData,
        documentFile
          ? {
              name: documentFile?.name,
              path: !askForFile ? documentFile?.path : undefined,
            }
          : undefined,
        documentFile?.name,
        BINEYE_FILE_FILTER
      );

      // The desktop app reports a cancelled dialog or a failed write in the result (it doesn't
      // throw): the document isn't saved then
      if (!file.success) {
        if (file.error !== 'user-cancelled') {
          showSnack(t('messages.file.save.error'), { variant: 'error' });
        }
        return;
      }

      markSaved(file.fileHandle ?? documentFile, content);
    } catch (error) {
      if (FileSystemAdapter.isDialogAbortError(error)) {
        return;
      }

      showSnack(t('messages.file.save.error'), { variant: 'error' });
    }
  };

  const handleSavePress = async () => {
    await doSaveFile(false);
  };

  const handleSaveAsPress = async () => {
    await doSaveFile(true);
  };

  const handleClosePress = async () => {
    // Read at click time: the last render can be older than the store
    if (useViewStateStore.getState().isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    // The start screen is what's there without a document
    void navigate('/');
    closeDocument();
  };

  return {
    documentFile,
    isUnsaved,
    handleNewPress,
    handleOpenPress,
    handleSavePress,
    handleSaveAsPress,
    handleClosePress,
  };
}
