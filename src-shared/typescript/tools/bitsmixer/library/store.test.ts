/** @jest-environment node */
import { removedName } from '../../../format/bitsmixer/library';
import { changesLibrary, LibraryStore, parseLibraryOp } from './store';
import { memoryFolder, memoryLock, testChainId, testFileText } from './test-support';

const id1 = testChainId(1);
const id2 = testChainId(2);
const stamp = '20261129T120000000Z';

function setup() {
  const folder = memoryFolder();
  const lock = memoryLock();
  return { folder, lock, store: new LibraryStore(folder, lock) };
}

/** Two stores on one folder and one lock: two windows of one host */
function twoWindows() {
  const folder = memoryFolder();
  const lock = memoryLock();
  return { folder, lock, a: new LibraryStore(folder, lock), b: new LibraryStore(folder, lock) };
}

describe('a write and its revision', () => {
  test('a new chain: written at revision 1, listed and read', async () => {
    const { store, folder } = setup();
    expect(await store.write(id1, testFileText(1, 1), null)).toEqual({ ok: true, revision: 1 });
    expect(folder.files.has(`chains/${id1}.json`)).toBe(true);
    expect(await store.list()).toEqual({
      ok: true,
      chains: [{ id: id1, text: testFileText(1, 1) }],
    });
    expect(await store.read(id1)).toEqual({ ok: true, text: testFileText(1, 1) });
    expect(await store.read(id2)).toEqual({ ok: true, text: null });
  });

  test('the next write names the revision it read', async () => {
    const { store } = setup();
    await store.write(id1, testFileText(1, 1), null);
    expect(await store.write(id1, testFileText(1, 2, 'x'), 1)).toEqual({ ok: true, revision: 2 });
    expect((await store.read(id1)).text).toBe(testFileText(1, 2, 'x'));
  });

  test('a stale revision: changed since read, with the current text, and nothing written', async () => {
    const { store } = setup();
    await store.write(id1, testFileText(1, 1), null);
    await store.write(id1, testFileText(1, 2, 'theirs'), 1);
    const r = await store.write(id1, testFileText(1, 2, 'mine'), 1);
    expect(r).toEqual({ ok: false, code: 'changed', current: testFileText(1, 2, 'theirs') });
    expect((await store.read(id1)).text).toBe(testFileText(1, 2, 'theirs'));
  });

  test('a new chain whose id is there already: changed', async () => {
    const { store } = setup();
    await store.write(id1, testFileText(1, 1), null);
    expect(await store.write(id1, testFileText(1, 1, 'other'), null)).toMatchObject({
      ok: false,
      code: 'changed',
      current: testFileText(1, 1),
    });
  });

  test('a write to a chain removed meanwhile: changed, with no current file', async () => {
    const { store } = setup();
    await store.write(id1, testFileText(1, 1), null);
    await store.remove(id1, 1, stamp);
    expect(await store.write(id1, testFileText(1, 2), 1)).toEqual({
      ok: false,
      code: 'changed',
      current: null,
    });
  });

  test('a file that can’t be read is never overwritten', async () => {
    const { store, folder } = setup();
    folder.files.set(`chains/${id1}.json`, '{ broken');
    expect(await store.write(id1, testFileText(1, 1), null)).toEqual({
      ok: false,
      code: 'unreadable',
      current: '{ broken',
    });
    expect(folder.files.get(`chains/${id1}.json`)).toBe('{ broken');
  });

  test('a file holding another chain than its name’s is never overwritten', async () => {
    const { store, folder } = setup();
    folder.files.set(`chains/${id1}.json`, testFileText(2, 1));
    expect(await store.write(id1, testFileText(1, 2), 1)).toMatchObject({
      ok: false,
      code: 'unreadable',
    });
    expect(folder.files.get(`chains/${id1}.json`)).toBe(testFileText(2, 1));
  });

  test.each([
    ['another chain in the text', () => testFileText(2, 1), null],
    ['a revision that isn’t the next', () => testFileText(1, 3), 1],
    ['a text that isn’t a library file', () => '{}', null],
  ])('refused before the lock: %s', async (_what, text, expect_) => {
    const { store, lock, folder } = setup();
    const r = await store.write(id1, text(), expect_);
    expect(r).toMatchObject({ ok: false, code: 'invalid' });
    expect(lock.most).toBe(0);
    expect(folder.files.size).toBe(0);
  });
});

describe('two windows', () => {
  test('two writes to one chain: one wins, the other is told it changed', async () => {
    const { a, b, folder, lock } = twoWindows();
    await a.write(id1, testFileText(1, 1), null);
    // Both read revision 1, then both write; the writes meet inside the folder's write
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    folder.pause = () => gate;
    const first = a.write(id1, testFileText(1, 2, 'from a'), 1);
    const second = b.write(id1, testFileText(1, 2, 'from b'), 1);
    await Promise.resolve();
    release();
    const [ra, rb] = await Promise.all([first, second]);
    expect(ra).toEqual({ ok: true, revision: 2 });
    expect(rb).toEqual({ ok: false, code: 'changed', current: testFileText(1, 2, 'from a') });
    expect(lock.most).toBe(1);
    expect((await a.read(id1)).text).toBe(testFileText(1, 2, 'from a'));
  });

  test('two windows writing two chains: both succeed', async () => {
    const { a, b } = twoWindows();
    const [ra, rb] = await Promise.all([
      a.write(id1, testFileText(1, 1), null),
      b.write(id2, testFileText(2, 1), null),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
    expect((await a.list()).chains.map(c => c.id)).toEqual([id1, id2]);
  });
});

describe('Removed', () => {
  test('remove moves the file, with its time; restore moves it back', async () => {
    const { store, folder } = setup();
    await store.write(id1, testFileText(1, 1), null);
    const r = await store.remove(id1, 1, stamp);
    expect(r).toEqual({ ok: true, name: removedName(id1, stamp) });
    expect(folder.files.has(`chains/${id1}.json`)).toBe(false);
    expect(folder.files.get(`removed/${id1}.${stamp}.json`)).toBe(testFileText(1, 1));
    expect((await store.list()).chains).toEqual([]);
    expect((await store.listRemoved()).removed).toEqual([
      { name: removedName(id1, stamp), text: testFileText(1, 1) },
    ]);
    expect(await store.restore(removedName(id1, stamp))).toEqual({ ok: true, id: id1 });
    expect((await store.read(id1)).text).toBe(testFileText(1, 1));
    expect((await store.listRemoved()).removed).toEqual([]);
  });

  test('a remove after another window’s write: changed', async () => {
    const { a, b } = twoWindows();
    await a.write(id1, testFileText(1, 1), null);
    await b.write(id1, testFileText(1, 2), 1);
    expect(await a.remove(id1, 1, stamp)).toMatchObject({ ok: false, code: 'changed' });
  });

  test('an unreadable file is removed with no revision', async () => {
    const { store, folder } = setup();
    folder.files.set(`chains/${id1}.json`, 'nope');
    expect(await store.remove(id1, 3, stamp)).toMatchObject({ ok: false, code: 'changed' });
    expect(await store.remove(id1, null, stamp)).toMatchObject({ ok: true });
  });

  test('restore while the library has that chain again: exists, nothing moved', async () => {
    const { store } = setup();
    await store.write(id1, testFileText(1, 1), null);
    await store.remove(id1, 1, stamp);
    await store.write(id1, testFileText(1, 1, 'new'), null);
    expect(await store.restore(removedName(id1, stamp))).toEqual({
      ok: false,
      code: 'exists',
      current: testFileText(1, 1, 'new'),
    });
    expect((await store.listRemoved()).removed).toHaveLength(1);
  });

  test('restore of one gone: missing', async () => {
    const { store } = setup();
    expect(await store.restore(removedName(id1, stamp))).toEqual({ ok: false, code: 'missing' });
  });

  test('deleteRemoved takes only a removed file’s name', async () => {
    const { store, folder } = setup();
    await store.write(id1, testFileText(1, 1), null);
    expect(await store.deleteRemoved(`${id1}.json`)).toMatchObject({ ok: false });
    expect(folder.files.size).toBe(1);
  });
});

describe('open', () => {
  test('the temp files of a writer killed mid-write go; nothing else does', async () => {
    const { store, folder } = setup();
    await store.write(id1, testFileText(1, 1), null);
    folder.files.set(`chains/${id1}.json.0a1b2c.tmp`, '{"tool":"bitsm');
    folder.files.set(`removed/${id1}.${stamp}.json.ffff.tmp`, '');
    expect(await store.open()).toEqual({ ok: true, swept: 2 });
    expect([...folder.files.keys()]).toEqual([`chains/${id1}.json`]);
  });

  test('a list shows chains only: no temp file, no stray name', async () => {
    const { store, folder } = setup();
    await store.write(id1, testFileText(1, 1), null);
    folder.files.set(`chains/${id1}.json.0a1b.tmp`, '{');
    folder.files.set('chains/notes.txt', 'x');
    expect((await store.list()).chains.map(c => c.id)).toEqual([id1]);
  });
});

describe('the operations from a page', () => {
  test('well formed', () => {
    expect(parseLibraryOp({ action: 'list' })).toEqual({ action: 'list' });
    expect(parseLibraryOp({ action: 'write', id: id1, text: 'x', expect: null })).toEqual({
      action: 'write',
      id: id1,
      text: 'x',
      expect: null,
    });
    expect(parseLibraryOp({ action: 'remove', id: id1, expect: 2, stamp })).toMatchObject({
      action: 'remove',
    });
    expect(parseLibraryOp({ action: 'restore', name: removedName(id1, stamp) })).toMatchObject({
      action: 'restore',
    });
  });

  test.each([
    { action: 'read', id: '../x' },
    { action: 'read', id: 'encode.pem.strip-decode' },
    { action: 'write', id: id1, text: 'x', expect: 0 },
    { action: 'write', id: id1, text: 1, expect: null },
    { action: 'remove', id: id1, expect: 1, stamp: 'yesterday' },
    { action: 'restore', name: `${id1}.json` },
    { action: 'deleteRemoved', name: '../../approvals.json' },
    { action: 'format' },
    null,
    'list',
  ])('refused: %p', v => {
    expect(parseLibraryOp(v)).toBeNull();
  });

  test('run answers each, and says which change the library', async () => {
    const { store } = setup();
    const write = { action: 'write', id: id1, text: testFileText(1, 1), expect: null } as const;
    const r = await store.run(write);
    expect(r).toEqual({ ok: true, revision: 1 });
    expect(changesLibrary(write, r)).toBe(true);
    expect(changesLibrary({ action: 'list' }, await store.run({ action: 'list' }))).toBe(false);
    expect(changesLibrary(write, { ok: false })).toBe(false);
  });
});
