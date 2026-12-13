/**
 * The app's Open: the platform's dialog, then the document in its own tool (a BitsMixer document's
 * first bytes say so; anything else is Words'). Words' toolbar and the start screen use it.
 */
import i18n from 'i18next';
import type { NavigateFunction } from 'react-router';
import { TOOL_ROUTES, type Tool } from '@shared/domain/tools';
import { tryLoadDocumentData } from '@shared/tools/words/document-loader';
import { showSnack } from '@shared/ui/snack';
import { fileSystem, FileSystemAdapter, type FileFilter } from '@utils/filesystem';
import {
  kindOfFile,
  kindOfPath,
  requestBitsMixerOpen,
} from '@features/tools/bitsmixer/open-request';
import { markSaved, openDocument } from '@/words/stores';

export const BINEYE_FILE_FILTER: FileFilter = {
  name: 'BinEye Files',
  extensions: ['.words.bineye', '.bineye'],
  mimeType: 'application/json',
  defaultExt: '.words.bineye', // Use specific extension for VS Code custom editor routing
};

/**
 * Picks a file and opens it. `confirm` is asked once the picked document's tool is known, before
 * anything of that tool's is replaced: false leaves everything as it is. Without it, the caller
 * asked about Words' document before, and BitsMixer keeps its own open document's changes
 */
export async function openPickedDocument(
  navigate: NavigateFunction,
  confirm?: (tool: Tool) => Promise<boolean>
): Promise<void> {
  try {
    const picked = await fileSystem.pickFile(BINEYE_FILE_FILTER);
    const kind = picked.path
      ? await kindOfPath(picked.path)
      : picked.file
        ? await kindOfFile(picked.file)
        : 'unknown';
    switch (kind) {
      case 'bitsmixer': {
        if (confirm && !(await confirm('bitsmixer'))) return;
        const asked = confirm !== undefined;
        // Not waited for: the tool shows a large file's progress
        void requestBitsMixerOpen(
          picked.path
            ? { path: picked.path, asked }
            : { file: picked.file as File, handle: picked.handle ?? null, asked }
        );
        void navigate(TOOL_ROUTES.bitsmixer);
        return;
      }
      case 'words':
      case 'unknown':
        break;
      default:
        return kind satisfies never;
    }
    const file = await fileSystem.readPicked(picked);
    const loaded = tryLoadDocumentData({ showErrorSnack: true, data: file.content });
    if (!loaded.success) return;
    if (confirm && !(await confirm('words'))) return;

    const opened = {
      name: file.fileHandle.name || 'Untitled.words.bineye',
      path: file.fileHandle.path,
    };
    openDocument(loaded.data, opened);
    // The document is what the file holds, also when the browser gives no path (File System
    // Access handles have none, and openDocument counts a file without a path as unsaved)
    markSaved(opened);
    void navigate(loaded.navigationRoute);
  } catch (error) {
    if (FileSystemAdapter.isDialogAbortError(error)) return;
    showSnack(i18n.t('messages.file.open.error'), { variant: 'error' });
  }
}
