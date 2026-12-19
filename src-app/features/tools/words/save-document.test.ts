/** A slow save of Words' document, and what happens to the document meanwhile */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { fileSystem } from '@utils/filesystem';
import { openDocument, useViewStateStore } from '@/words/stores';
import { saveWordsDocument, wordsSavesEnd } from './save-document';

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
