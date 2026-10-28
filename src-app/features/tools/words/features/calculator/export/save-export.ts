/**
 * Saving an export file, by host. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host.
 */
import { fileSystem, FileFilter } from '@utils/filesystem';
import { isCppBackend, isVSCode } from '@utils/system';

/** The `exportFailed` message in VS Code until task 30 adds the `saveExport` message */
export const VSCODE_SAVE_UNSUPPORTED = 'Saving exports is not supported in VS Code yet';

/** A cancelled save dialog is not an error: the caller shows nothing */
export type SaveExportStatus = 'saved' | 'cancelled';

/**
 * Let the user choose where to save `fileName`, then `build` the file and write it. The dialog
 * comes first: the browser's picker needs the click's user activation (about 5 s), and a cancel
 * builds nothing. Throws when the file can't be built or saved.
 *
 * - Web: the File System Access picker, then the Blob is written to the handle. Without the
 *   picker, the file is built and downloaded. A failed build removes the empty file the picker
 *   created (`discardPickedFile`).
 * - Desktop: `showSaveDialog`, then `writeFile` (SVG, as text) or `writeBinaryFile` (PNG).
 * - VS Code: not supported yet (task 30).
 */
export async function saveExportFile(
  build: () => Promise<Blob>,
  fileName: string,
  filter: FileFilter
): Promise<SaveExportStatus> {
  if (isVSCode) {
    // Task 30: a `saveExport` request to the extension
    throw new Error(VSCODE_SAVE_UNSUPPORTED);
  }

  const pickedAt = Date.now();
  const target = await fileSystem.pickSaveFile(fileName, filter);
  if (target === 'cancelled') return 'cancelled';

  let data: Blob;
  try {
    data = await build();
  } catch (error) {
    await fileSystem.discardPickedFile(target, pickedAt);
    throw error;
  }

  // The desktop writes an SVG as text (`writeFile`) and a PNG as base64 (`writeBinaryFile`)
  const content = isCppBackend && data.type === 'image/svg+xml' ? await data.text() : data;
  const result = await fileSystem.writeSaveFile(target, content);
  if (!result.success) {
    throw new Error(result.error ?? 'file-write-failed');
  }
  return 'saved';
}
