import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { BinEyeTools } from '@shared/domain/tools';
import { useSheetsStore } from '@/words/stores';
import { FileSystemAdapter } from '@utils/filesystem';

type VscodeSessionData = WindowEventMap['vscode-session-data']['detail'];

/**
 * Loads the document the VS Code extension sends (after `ready`, and when the text document
 * changes outside the webview). The restored session's view state stays for the sheets the
 * document still has, and the file name comes from the document's path.
 */
export function loadVscodeDocument(
  detail: Pick<VscodeSessionData, 'data' | 'filePath'>
): { success: true } | { success: false; error: string } {
  const data =
    'rawContent' in detail.data && detail.data.rawContent ? detail.data.rawContent : detail.data;

  const loaded = tryLoadDocumentData({ showErrorSnack: false, data });

  if (!loaded.success) {
    return { success: false, error: loaded.error };
  }

  if (loaded.tool === BinEyeTools.Words) {
    const { filePath } = detail;
    useSheetsStore
      .getState()
      .loadWordsDocument(
        loaded.data,
        filePath ? { name: FileSystemAdapter.getFileNameFromPath(filePath) } : undefined,
        { keepViewState: true }
      );
  }

  return { success: true };
}
