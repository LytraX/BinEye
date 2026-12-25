/**
 * The file the browser's picker chose, when the save fails. Chromium empties a chosen file as the
 * picker closes, and a write goes to a side file that replaces it only when the write commits, so
 * after a failure the chosen file is empty: it's removed. A file that still holds bytes (a
 * browser that leaves it as it was) isn't touched.
 */
export async function removePicked(
  out: FileSystemFileHandle
): Promise<'removed' | 'kept' | 'untouched'> {
  try {
    if ((await out.getFile()).size > 0) return 'untouched';
    const h = out as FileSystemFileHandle & { remove?: () => Promise<void> };
    if (!h.remove) return 'kept';
    await h.remove();
    return 'removed';
  } catch {
    return 'kept';
  }
}
