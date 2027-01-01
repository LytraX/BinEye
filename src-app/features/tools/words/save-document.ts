/** Words' Save: the user's, whose file the app may ask for, and an agent's, with no dialog */
import i18n from 'i18next';
import { serializeDocument } from '@shared/format/words';
import { showSnack } from '@shared/ui/snack';
import {
  fileSystem,
  FileSystemAdapter,
  type BinEyeFileHandle,
  type SaveFileResult,
} from '@utils/filesystem';
import { saveErrorText } from '@utils/save-error';
import {
  historySnapshot,
  markFileEmptied,
  markSaved,
  useDocumentStore,
  useViewStateStore,
  wordsDocumentLoad,
} from '@/words/stores';
import { askAboutChanged } from '@features/tools/ask-about-changed';
import { BINEYE_FILE_FILTER } from '@features/tools/open-document';

type SavedFile = Parameters<typeof markSaved>[0];

let saving: Promise<unknown> = Promise.resolve();
let underWay = 0;

/** Resolves once the saves under way have ended, their dialogs included */
export async function wordsSavesEnd(): Promise<void> {
  for (let seen: unknown = null; seen !== saving; ) await (seen = saving);
}

/**
 * `write` gives the file it wrote, or null; `own` is the document's file. One save at a time: what the
 * file was is known once the one before has ended. A document opened meanwhile has its own file
 */
function save(write: (text: string, own: SavedFile) => Promise<SavedFile>): Promise<boolean> {
  const load = wordsDocumentLoad();
  const content = historySnapshot();
  const text = serializeDocument(useDocumentStore.getState().getDocument());
  const { file: own } = useViewStateStore.getState();
  const start = () =>
    write(text, load === wordsDocumentLoad() ? useViewStateStore.getState().file : own);
  const saved = (underWay ? saving.then(start) : start())
    .then(file => {
      if (file && load === wordsDocumentLoad()) markSaved(file, content);
      return file !== null;
    })
    .finally(() => underWay--);
  underWay++;
  saving = Promise.allSettled([saving, saved]);
  return saved;
}

let userSave: Promise<boolean> | null = null;

/** The user's Save, or Save As: whether it was saved */
export async function saveWordsAsUser(askForFile = false): Promise<boolean> {
  // Pressed again while one is under way: only what that one didn't save, and no question twice
  while (userSave) {
    if (!(await userSave)) return false;
    if (!askForFile && !useViewStateStore.getState().isUnsaved) return true;
  }
  userSave = saveAsUser(askForFile);
  try {
    return await userSave;
  } finally {
    userSave = null;
  }
}

async function saveAsUser(askForFile: boolean): Promise<boolean> {
  const failed = (saved?: SaveFileResult) => showSnack(saveErrorText(saved), { variant: 'error' });
  try {
    return await save(async (text, file) => {
      const saveInto = (into?: BinEyeFileHandle) =>
        fileSystem.saveFile(text, into, file?.name, BINEYE_FILE_FILTER, file);
      let saved = await saveInto(askForFile ? undefined : (file ?? undefined));
      // Again after each answer, as the file can change while it's asked about
      while (file && saved.error === 'file-changed') {
        const answer = await askAboutChanged(file.name);
        if (!answer) return null;
        saved = await saveInto(answer === 'replace' ? { ...file, mark: saved.mark } : undefined);
      }
      if (saved.success) return saved.fileHandle ?? file;
      if (saved.error === 'own-file-emptied') markFileEmptied();
      // The desktop gives a cancelled dialog or a failed write as the result
      if (saved.error !== 'user-cancelled') failed(saved);
      return null;
    });
  } catch (error) {
    if (!FileSystemAdapter.isDialogAbortError(error)) failed();
    return false;
  }
}

/**
 * Saves over the document's own file, or into another: why it couldn't, in the app's words. With
 * nobody to ask, what another program has changed stays
 */
export async function saveWordsDocument(path?: string): Promise<string | null> {
  const targetOf = (own: SavedFile) =>
    path === undefined || path === own?.path
      ? own
      : { path, name: FileSystemAdapter.getFileNameFromPath(path) };
  const into = targetOf(useViewStateStore.getState().file);
  if (!into?.path) return saveErrorText();
  let saved: SaveFileResult | undefined;
  try {
    await save(async (text, own) => {
      const target = targetOf(own) ?? into;
      saved = await fileSystem.writeSaveFile(target, text);
      if (!saved.success) throw new Error(saved.error);
      return saved.fileHandle ?? target;
    });
  } catch (error) {
    if (saved?.error === 'file-changed')
      return i18n.t('messages.file.changed.text', { name: into.name });
    console.error('words: the save for an agent', error);
    return saveErrorText(saved);
  }
  return null;
}
