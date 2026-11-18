/**
 * Saving an export file, by host. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host.
 */
import { fileSystem, FileFilter } from '@utils/filesystem';
import { isCppBackend } from '@utils/system';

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
  filter: FileFilter
): Promise<SaveExportStatus> {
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
