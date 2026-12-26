import { runtime } from '@/bitsmixer/engine/runtime';
import { useSourceStore } from '@/bitsmixer/stores/source-store';

/**
 * Closes a file the engine has open, unless a source reads it: on the desktop a file opened twice is
 * open once, under one id. Whether it closed
 */
export async function closeUnread(file: string): Promise<boolean> {
  const read = Object.values(useSourceStore.getState().sources).some(
    s => s.file === file || (s.value && 'file' in s.value && s.value.file === file)
  );
  if (!read) await (await runtime.ensureClient()).closeFile(file).catch(() => undefined);
  return !read;
}
