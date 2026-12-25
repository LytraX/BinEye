/**
 * Saving an export file, by host. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host.
 */
import { fileSystem, type FileFilter, type FileSystemAdapter } from '@utils/filesystem';
import { saveErrorText } from '@utils/save-error';
import { isCppBackend } from '@utils/system';

/** What an export asks of its host: the app's file system, or a tool's own way to its host */
export type ExportFiles = Pick<
  FileSystemAdapter,
  'pickSaveFile' | 'writeSaveFile' | 'discardPickedFile'
>;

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
 * - VS Code: the extension's save dialog (`pickSaveFile`), then the Blob's bytes to the file the
 *   user chose (`writeSaveFile`).
 */
export async function saveExportFile(
  build: () => Promise<Blob>,
  fileName: string,
  filter: FileFilter,
  files: ExportFiles = fileSystem
): Promise<SaveExportStatus> {
  const pickedAt = Date.now();
  const target = await files.pickSaveFile(fileName, filter);
  if (target === 'cancelled') return 'cancelled';

  let data: Blob;
  try {
    data = await build();
  } catch (error) {
    await files.discardPickedFile(target, pickedAt);
    throw error;
  }

  // The desktop writes an SVG as text (`writeFile`) and a PNG as base64 (`writeBinaryFile`)
  const content = isCppBackend && data.type === 'image/svg+xml' ? await data.text() : data;
  const result = await files.writeSaveFile(target, content);
  if (!result.success) {
    throw new Error(saveErrorText(result));
  }
  return 'saved';
}
