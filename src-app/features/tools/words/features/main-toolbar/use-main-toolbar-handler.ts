import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { fileSystem, FileSystemAdapter, type FileFilter } from '@utils/filesystem';
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { SheetTypes } from '@shared/tools/words/domain/sheet';
import { showSnack } from '@shared/ui/snack';
import { useBitsStore, useSheetsStore } from '@/words/stores';
import { usePrompts } from '@/words/ui/use-prompts';

const BINEYE_FILE_FILTER: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye', '.bineye'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye', // Use specific extension for VS Code custom editor routing
};

export function useMainToolbarHandler() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isUnsaved = useSheetsStore(state => state.isUnsaved);
  const documentFile = useSheetsStore(state => state.documentFile);
  const { askForUnsavedFile } = usePrompts();

  const handleNewPress = async () => {
    if (isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    useBitsStore.getState().reset();
    useSheetsStore.getState().reset();
    useSheetsStore.getState().addSheet(SheetTypes.Number);
  };

  const handleOpenPress = async () => {
    if (isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    try {
      const file = await fileSystem.openFile(BINEYE_FILE_FILTER);

      const loaded = tryLoadDocumentData({ showErrorSnack: true, data: file.content });

      if (loaded.success) {
        useSheetsStore.getState().loadWordsDocument(loaded.data, {
          name: file.fileHandle.name || 'Untitled.words.bineye',
          path: file.fileHandle.path,
        });
        void navigate(loaded.navigationRoute);
      }
    } catch (error) {
      if (FileSystemAdapter.isDialogAbortError(error)) {
        return;
      }

      showSnack(t('messages.file.open.error'), { variant: 'error' });
    }
  };

  const doSaveFile = async (askForFile = false) => {
    try {
      const document = useSheetsStore.getState().getWordsDocument();
      const documentFile = useSheetsStore.getState().documentFile;
      const fileData = document.toFileData();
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

      useSheetsStore
        .getState()
        .updateWordsDocumentFileState(file.fileHandle ?? documentFile, false);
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
    if (isUnsaved) {
      const discard = await askForUnsavedFile();
      if (!discard) {
        return;
      }
    }

    useSheetsStore.getState().reset();
    useBitsStore.getState().reset();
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
