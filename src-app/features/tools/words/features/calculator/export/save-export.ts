/**
 * Saving an export file, by host. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host.
 */
import { downloadBlob } from '@utils/graphics/export';
import { fileSystem, FileFilter, FileSystemAdapter } from '@utils/filesystem';
import { isCppBackend, isVSCode } from '@utils/system';

/** The `exportFailed` message in VS Code until task 30 adds the `saveExport` message */
export const VSCODE_SAVE_UNSUPPORTED = 'Saving exports is not supported in VS Code yet';

/** A cancelled save dialog is not an error: the caller shows nothing */
export type SaveExportStatus = 'saved' | 'cancelled';

/** Let the user save `data` as `fileName`; throws when the file can't be saved */
export async function saveExportFile(
  data: Blob,
  fileName: string,
  filter: FileFilter
): Promise<SaveExportStatus> {
  if (isVSCode) {
    // Task 30: a `saveExport` request to the extension
    throw new Error(VSCODE_SAVE_UNSUPPORTED);
  }

  if (isCppBackend) {
    return saveOnDesktop(data, fileName, filter);
  }

  // The File System Access picker, or a download in browsers without it
  try {
    await fileSystem.saveFile(data, undefined, fileName, filter);
  } catch (error) {
    if (FileSystemAdapter.isDialogAbortError(error)) return 'cancelled';
    throw error;
  }
  return 'saved';
}

/** The desktop app: `showSaveDialog`, then `writeFile` (text) */
async function saveOnDesktop(
  data: Blob,
  fileName: string,
  filter: FileFilter
): Promise<SaveExportStatus> {
  if (data.type !== 'image/svg+xml') {
    // Task 29: `showSaveDialog`, then `writeBinaryFile`. Until then a PNG is a download, which
    // depends on the webview's download handling.
    downloadBlob(data, fileName);
    return 'saved';
  }

  const result = await fileSystem.saveFile(await data.text(), undefined, fileName, filter);
  if (result.success) return 'saved';
  if (result.error === 'user-cancelled') return 'cancelled';
  throw new Error(result.error ?? 'file-write-failed');
}
