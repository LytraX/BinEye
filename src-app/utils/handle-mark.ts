import { fileMark, markedBlob } from '@shared/utils/file-mark';

/** The mark (file-mark.ts) of the file behind a browser's handle, now; null when it was removed */
export async function handleMark(
  handle: FileSystemFileHandle,
  was: string | null = null,
  whole = false
): Promise<string | null> {
  try {
    return await fileMark(markedBlob(await handle.getFile()), was, whole);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
  }
}
