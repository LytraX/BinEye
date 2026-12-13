import { useTranslation } from 'react-i18next';
import {
  kindOfFile,
  kindOfPath,
  requestBitsMixerOpen,
} from '@features/tools/bitsmixer/open-request';
import { useNavigate } from 'react-router';
import { fileSystem, FileSystemAdapter, type FileFilter } from '@utils/filesystem';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { tryLoadDocumentData } from '@shared/tools/words/document-loader';
import { serializeDocument } from '@shared/format/words';
import { showSnack } from '@shared/ui/snack';
import {
  closeDocument,
  historySnapshot,
  markSaved,
  newDocument,
  openDocument,
  useDocumentFile,
  useDocumentStore,
  useIsUnsaved,
  useViewStateStore,
} from '@/words/stores';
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

    try {
      const picked = await fileSystem.pickFile(BINEYE_FILE_FILTER);
      // A BitsMixer document goes to BitsMixer (its first bytes say so); anything else is read
      // here
      const kind = picked.path
        ? await kindOfPath(picked.path)
        : picked.file
          ? await kindOfFile(picked.file)
          : 'unknown';
      switch (kind) {
        case 'bitsmixer':
          requestBitsMixerOpen(
            picked.path
              ? { path: picked.path }
              : { file: picked.file as File, handle: picked.handle ?? null }
          );
          void navigate(TOOL_ROUTES.bitsmixer);
          return;
        case 'words':
        case 'unknown':
          break;
        default:
          return kind satisfies never;
      }
      const file = await fileSystem.readPicked(picked);

      const loaded = tryLoadDocumentData({ showErrorSnack: true, data: file.content });

      if (loaded.success) {
        const opened = {
          name: file.fileHandle.name || 'Untitled.words.bineye',
          path: file.fileHandle.path,
        };
        openDocument(loaded.data, opened);
        // The document is what the file holds, also when the browser gives no path (File System
        // Access handles have none, and openDocument counts a file without a path as unsaved)
        markSaved(opened);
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
