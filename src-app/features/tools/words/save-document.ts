/** Words' Save with no dialog, for an agent's server: the toolbar's has the user choose the file */
import i18n from 'i18next';
import { serializeDocument } from '@shared/format/words';
import { fileSystem, FileSystemAdapter } from '@utils/filesystem';
import { historySnapshot, markSaved, useDocumentStore, useViewStateStore } from '@/words/stores';

/** Saves over the document's own file, or into another: why it couldn't, in the app's words */
export async function saveWordsDocument(path?: string): Promise<string | null> {
  const { file } = useViewStateStore.getState();
  const target =
    path === undefined ? file : { path, name: FileSystemAdapter.getFileNameFromPath(path) };
  if (!target?.path) return i18n.t('messages.file.save.error');
  const content = historySnapshot();
  const text = serializeDocument(useDocumentStore.getState().getDocument());
  try {
    const saved = await fileSystem.writeSaveFile(target, text);
    if (!saved.success) throw new Error(saved.error);
  } catch (error) {
    console.error('words: the save for an agent', error);
    return i18n.t('messages.file.save.error');
  }
  markSaved(target, content);
  return null;
}
