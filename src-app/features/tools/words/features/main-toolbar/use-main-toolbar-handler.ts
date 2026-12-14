import { useRef } from 'react';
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
import { useCloseDocument } from '@features/tools/use-close-document';
import type { SheetType } from '@shared/tools/words/domain/sheet';
import { usePrompts } from '@/words/ui/use-prompts';

export function useMainToolbarHandler() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isUnsaved = useIsUnsaved();
  const documentFile = useDocumentFile();
  const { askForUnsavedFile } = usePrompts();
  /** The save under way, its dialog included */
  const saving = useRef<Promise<void>>(Promise.resolve());

  // Read at click time: the last render can be older than the store
  const confirmLeave = async () =>
    !useViewStateStore.getState().isUnsaved || (await askForUnsavedFile());

  const handleNewPress = async (type?: SheetType) => {
    if (await confirmLeave()) newDocument(type);
  };

  const handleOpenPress = async () => {
    if (await confirmLeave()) await openPickedDocument(navigate);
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

  const handleSavePress = () => {
    saving.current = doSaveFile(false);
  };

  const handleSaveAsPress = () => {
    saving.current = doSaveFile(true);
  };

  // A save that ended after the document went would name its file for the next one
  const handleClosePress = useCloseDocument({
    settled: () => saving.current,
    confirm: confirmLeave,
    close: closeDocument,
  });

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
