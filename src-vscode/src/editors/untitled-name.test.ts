/**
 * nextUntitledName (untitled-name.ts): the open untitled documents and tabs and the files on disk
 * both rule a name out, so a New never opens a document that is already there.
 */
import { nextUntitledName, untitledFileName } from './untitled-name';

/** `isFile` for a folder holding `files`, recording what it was asked */
function folder(...files: string[]) {
  const asked: string[] = [];
  const isFile = (name: string) => {
    asked.push(name);
    return Promise.resolve(files.includes(name));
  };
  return { asked, isFile };
}

describe('untitledFileName', () => {
  it('names the document Untitled-<n>.words.bineye', () => {
    expect(untitledFileName(1)).toBe('Untitled-1.words.bineye');
    expect(untitledFileName(12)).toBe('Untitled-12.words.bineye');
  });
});

describe('nextUntitledName', () => {
  it('is Untitled-1 when nothing is open and there are no files', async () => {
    expect(await nextUntitledName([], folder().isFile)).toBe('Untitled-1.words.bineye');
  });

  it('skips the untitled documents that are open (a second New in a session)', async () => {
    const taken = ['Untitled-1.words.bineye', 'Untitled-2.words.bineye'];
    expect(await nextUntitledName(taken, folder().isFile)).toBe('Untitled-3.words.bineye');
  });

  it('skips a restored Untitled-1 after a restart (no counter across sessions)', async () => {
    expect(await nextUntitledName(['Untitled-1.words.bineye'], folder().isFile)).toBe(
      'Untitled-2.words.bineye'
    );
  });

  it('takes the first free name, also below the open ones', async () => {
    const taken = ['Untitled-2.words.bineye', 'Untitled-3.words.bineye'];
    expect(await nextUntitledName(taken, folder().isFile)).toBe('Untitled-1.words.bineye');
  });

  it('skips files on disk', async () => {
    const { isFile } = folder('Untitled-1.words.bineye', 'Untitled-3.words.bineye');
    expect(await nextUntitledName([], isFile)).toBe('Untitled-2.words.bineye');
  });

  it('skips names taken either way', async () => {
    const { isFile } = folder('Untitled-2.words.bineye');
    expect(await nextUntitledName(['Untitled-1.words.bineye'], isFile)).toBe(
      'Untitled-3.words.bineye'
    );
  });

  it('compares the open names without case', async () => {
    expect(await nextUntitledName(['untitled-1.WORDS.bineye'], folder().isFile)).toBe(
      'Untitled-2.words.bineye'
    );
  });

  it('ignores other open names', async () => {
    const taken = ['Untitled-1', 'Untitled-1.txt', 'Example.words.bineye'];
    expect(await nextUntitledName(taken, folder().isFile)).toBe('Untitled-1.words.bineye');
  });

  it('asks about files only for names that are not taken', async () => {
    const { asked, isFile } = folder('Untitled-2.words.bineye');
    await nextUntitledName(['Untitled-1.words.bineye'], isFile);
    expect(asked).toEqual(['Untitled-2.words.bineye', 'Untitled-3.words.bineye']);
  });
});
