/** Words' Save: the user's, whose file the app may ask for, and an agent's, with no dialog */
import i18n from 'i18next';
import { serializeDocument } from '@shared/format/words';
import { showSnack } from '@shared/ui/snack';
import { fileSystem, FileSystemAdapter } from '@utils/filesystem';
import {
  historySnapshot,
  markSaved,
  useDocumentStore,
  useViewStateStore,
  wordsDocumentLoad,
} from '@/words/stores';
import { BINEYE_FILE_FILTER } from '@features/tools/open-document';

type SavedFile = Parameters<typeof markSaved>[0];

/** Why a save failed, where the host says it */
function whyNot(error: unknown): string {
  const key = `messages.file.save.${String(error)}`;
  return i18n.t(i18n.exists(key) ? key : 'messages.file.save.error');
}

let saving: Promise<unknown> = Promise.resolve();

/** Resolves once the saves under way have ended, their dialogs included */
export async function wordsSavesEnd(): Promise<void> {
  for (let seen: unknown = null; seen !== saving; ) await (seen = saving);
}

/** `write` gives the file it wrote, or null. A document opened meanwhile has its own file */
function save(write: (text: string) => Promise<SavedFile>): Promise<boolean> {
  const load = wordsDocumentLoad();
  const content = historySnapshot();
  const saved = write(serializeDocument(useDocumentStore.getState().getDocument())).then(file => {
    if (file && load === wordsDocumentLoad()) markSaved(file, content);
    return file !== null;
  });
  saving = Promise.allSettled([saving, saved]);
  return saved;
}

/** The user's Save, or Save As: whether it was saved */
export async function saveWordsAsUser(askForFile = false): Promise<boolean> {
  const { file } = useViewStateStore.getState();
  const failed = (error?: string) => showSnack(whyNot(error), { variant: 'error' });
  try {
    return await save(async text => {
      const saved = await fileSystem.saveFile(
        text,
        askForFile ? undefined : (file ?? undefined),
        file?.name,
        BINEYE_FILE_FILTER
      );
      if (saved.success) return saved.fileHandle ?? file;
      // The desktop gives a cancelled dialog or a failed write as the result
      if (saved.error !== 'user-cancelled') failed(saved.error);
      return null;
    });
  } catch (error) {
    if (!FileSystemAdapter.isDialogAbortError(error)) failed();
    return false;
  }
}

/** Saves over the document's own file, or into another: why it couldn't, in the app's words */
export async function saveWordsDocument(path?: string): Promise<string | null> {
  const { file } = useViewStateStore.getState();
  const target =
    path === undefined ? file : { path, name: FileSystemAdapter.getFileNameFromPath(path) };
  if (!target?.path) return i18n.t('messages.file.save.error');
  try {
    await save(async text => {
      const saved = await fileSystem.writeSaveFile(target, text);
      if (!saved.success) throw new Error(saved.error);
      return target;
    });
  } catch (error) {
    console.error('words: the save for an agent', error);
    return whyNot(error instanceof Error ? error.message : undefined);
  }
  return null;
}
