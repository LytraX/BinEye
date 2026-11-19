import {
  baseName,
  DocumentFile,
  editorFor,
  findFilesExclude,
  listDocuments,
  relativeFolder,
  runOpenDocument,
} from './documents';

/** A workspace file as the view's findFiles result arrives (Windows separators) */
const file = (rootName: string, rootPath: string, ...inside: string[]): DocumentFile => ({
  path: [rootPath, ...inside].join('\\'),
  rootPath,
  rootName,
});

describe('editorFor', () => {
  it("opens a BitsMixer sheet in BitsMixer's editor, with its icon; anything else in Words'", () => {
    expect(editorFor('C:\\ws\\a.bitsmixer.bineye')).toEqual({
      viewType: 'bineye.bitsmixer.editor',
      tool: 'bitsmixer',
    });
    expect(editorFor('/ws/A.BitsMixer.BinEye').tool).toBe('bitsmixer');
    expect(editorFor('/ws/a.words.bineye')).toEqual({
      viewType: 'bineye.words.editor',
      tool: 'words',
    });
    expect(editorFor('/ws/old.bineye').tool).toBe('words');
    expect(editorFor('/ws/bitsmixer.bineye').tool).toBe('words');
  });
});

describe('listDocuments', () => {
  const root = 'd:\\ws\\app';

  it('lists a flat workspace by name, cut at the cap', () => {
    const files = [
      file('app', root, 'beta.words.bineye'),
      file('app', root, 'Alpha.words.bineye'),
      file('app', root, 'notes.md.bineye'),
    ];
    const list = listDocuments(files, 2);
    expect(list.items.map(i => i.name)).toEqual(['Alpha.words.bineye', 'beta.words.bineye']);
    expect(list.capped).toBe(true);
  });

  it('sorts by the workspace path case-insensitively: root files, then each folder', () => {
    const files = [
      file('app', root, 'docs', 'zeta.words.bineye'),
      file('app', root, 'Zebra.words.bineye'),
      file('app', root, 'docs', 'Alpha.words.bineye'),
      file('app', root, 'docs', 'old', 'm.words.bineye'),
    ];
    const list = listDocuments(files);
    expect(list.items.map(i => i.path)).toEqual([
      `${root}\\Zebra.words.bineye`, // at the folder's root: before the subfolders
      `${root}\\docs\\Alpha.words.bineye`,
      `${root}\\docs\\old\\m.words.bineye`, // a folder groups its files, before its names after
      `${root}\\docs\\zeta.words.bineye`,
    ]);
    expect(list.capped).toBe(false);
  });

  it('describes each file with its folder, relative to the workspace folder', () => {
    const list = listDocuments([
      file('app', root, 'at-root.words.bineye'),
      file('app', root, 'docs', 'deep', 'nested.words.bineye'),
      file('app', root, 'Docs', 'CASE.words.bineye'),
    ]);
    const byName = Object.fromEntries(list.items.map(i => [i.name, i.description]));
    expect(byName['at-root.words.bineye']).toBe('app'); // at the folder's root: the folder itself
    expect(byName['nested.words.bineye']).toBe('docs/deep'); // `/` separators
    expect(byName['CASE.words.bineye']).toBe('Docs'); // the folder as it is on disk
  });

  it('names the workspace folder first when there is more than one', () => {
    const files = [
      file('api', 'd:\\ws\\api', 'a.words.bineye'),
      file('web', 'd:\\ws\\web', 'docs', 'b.words.bineye'),
    ];
    const list = listDocuments(files);
    const byName = Object.fromEntries(list.items.map(i => [i.name, i.description]));
    expect(byName['a.words.bineye']).toBe('api');
    expect(byName['b.words.bineye']).toBe('web/docs');
    // and the order groups by folder
    expect(list.items.map(i => i.name)).toEqual(['a.words.bineye', 'b.words.bineye']);
  });

  it('handles an empty workspace', () => {
    expect(listDocuments([])).toEqual({ items: [], capped: false });
  });
});

describe('baseName and relativeFolder', () => {
  it('reads the name after the last separator of either kind', () => {
    expect(baseName('d:\\ws\\a.words.bineye')).toBe('a.words.bineye');
    expect(baseName('/ws/a.words.bineye')).toBe('a.words.bineye');
    expect(baseName('a.words.bineye')).toBe('a.words.bineye');
  });

  it('compares the folder prefix case-insensitively (Windows)', () => {
    expect(relativeFolder('D:\\WS\\docs\\a.words.bineye', 'd:\\ws')).toBe('docs');
    expect(relativeFolder('d:\\ws\\a.words.bineye', 'D:\\WS')).toBe('');
  });

  it('keeps the whole folder when the file is not under it', () => {
    expect(relativeFolder('/elsewhere/a.words.bineye', '/ws')).toBe('/elsewhere');
  });
});

describe('findFilesExclude', () => {
  it('always excludes node_modules and wraps the enabled search.exclude patterns', () => {
    expect(
      findFilesExclude({
        '**/node_modules': true,
        '**/bower_components': true,
        '**/*.code-search': true,
        '**/dist': false, // the user switched it off
        '**/out': null, // removed default
      })
    ).toBe('{**/node_modules/**,**/node_modules,**/bower_components,**/*.code-search}');
  });

  it('still excludes node_modules when the setting is empty', () => {
    expect(findFilesExclude({})).toBe('{**/node_modules/**}');
  });

  it('does not repeat node_modules', () => {
    expect(findFilesExclude({ '**/node_modules/**': true })).toBe('{**/node_modules/**}');
  });
});

describe('runOpenDocument', () => {
  it('opens the picked file in the BinEye editor, once', async () => {
    const opened: string[] = [];
    const openedFile = await runOpenDocument({
      showOpenDialog: () => Promise.resolve('d:\\ws\\a.words.bineye'),
      openInBinEye: file => {
        opened.push(file);
        return Promise.resolve();
      },
    });
    expect(openedFile).toBe(true);
    expect(opened).toEqual(['d:\\ws\\a.words.bineye']);
  });

  it('does nothing on cancel', async () => {
    const openInBinEye = jest.fn();
    const openedFile = await runOpenDocument({
      showOpenDialog: () => Promise.resolve(undefined),
      openInBinEye,
    });
    expect(openedFile).toBe(false);
    expect(openInBinEye).not.toHaveBeenCalled();
  });
});
