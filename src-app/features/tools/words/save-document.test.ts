/** A slow save of Words' document, and what happens to the document meanwhile */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { fileSystem } from '@utils/filesystem';
import { openDocument, useViewStateStore } from '@/words/stores';
import { showSnack } from '@shared/ui/snack';
import { saveWordsAsUser, saveWordsDocument, wordsSavesEnd } from './save-document';

jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));

const open = (name: string) =>
  openDocument(createEmptyDocument(), { name, path: `C:/${name}` }, { unsaved: true });

function slowWrite() {
  let end: () => void = () => undefined;
  jest
    .spyOn(fileSystem, 'writeSaveFile')
    .mockReturnValue(new Promise(resolve => (end = () => resolve({ success: true }))));
  return () => end();
}

it('marks no other document as saved to the file of the one it saved', async () => {
  const end = slowWrite();
  open('first');
  const saved = saveWordsDocument();
  open('second');
  end();
  expect(await saved).toBeNull();
  expect(useViewStateStore.getState()).toMatchObject({
    isUnsaved: true,
    file: { name: 'second', path: 'C:/second' },
  });
});

it('is waited for by the toolbar’s Close', async () => {
  const end = slowWrite();
  open('first');
  void saveWordsDocument();
  const ended = jest.fn();
  void wordsSavesEnd().then(ended);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(ended).not.toHaveBeenCalled();
  end();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(ended).toHaveBeenCalled();
  expect(useViewStateStore.getState().isUnsaved).toBe(false);
});

it('a file left empty can be saved again, though nothing was changed', async () => {
  openDocument(createEmptyDocument(), { name: 'first', path: 'C:/first' }, { unsaved: false });
  const emptied = { success: false, error: 'own-file-emptied' };
  jest.spyOn(fileSystem, 'saveFile').mockResolvedValue(emptied);
  expect(await saveWordsAsUser(true)).toBe(false);
  const said = 'Your file is empty until you save it again';
  expect(showSnack).toHaveBeenLastCalledWith(said, { variant: 'error' });
  expect(useViewStateStore.getState().isUnsaved).toBe(true);
});

it.each([
  ['file-read-only', 'This file is read-only'],
  ['folder-read-only', 'This folder is read-only'],
  ['save-file-open', 'Another program has the file open; close it and try again'],
  ['disk-full', 'The disk is full'],
  [
    'save-stage-kept',
    'BinEye couldn’t finish writing the file. The complete data is kept at C:/first.0123.tmp',
  ],
  ['file-write-failed', 'An error occurred while saving the file'],
])('says why a file couldn’t be written: %s', async (error, words) => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const refused = { success: false, error, keptAt: 'C:/first.0123.tmp' };
  jest.spyOn(fileSystem, 'saveFile').mockResolvedValue(refused);
  jest.spyOn(fileSystem, 'writeSaveFile').mockResolvedValue(refused);
  open('first');
  expect(await saveWordsAsUser()).toBe(false);
  expect(showSnack).toHaveBeenLastCalledWith(words, { variant: 'error' });
  expect(await saveWordsDocument()).toBe(words);
  expect(useViewStateStore.getState().isUnsaved).toBe(true);
});
