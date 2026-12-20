/**
 * What puts a document in the list of recent ones, over a stand-in of the desktop's storage file
 * and its bindings: a file opened or saved, and nothing else
 */
import '@i18n';
import type { LookedForFile } from '@shared/host/bindings';
import { createEmptyDocument } from '@shared/format/words';
import { readRecent, RECENT_KEY } from './recent-list';

let file: Record<string, string>;
let leadsTo: (path: string) => Promise<LookedForFile>;

/** A window's start, over the storage file as it is */
async function page() {
  jest.resetModules();
  window.bineye = {
    backend: { implementation: 'cpp', msPackageName: null, installKind: null },
    storage: { ...file },
    readStorage: () => ({ status: 'changed', storage: { ...file }, stamp: 'now' }),
  };
  Object.assign(window, {
    writeStorage: (json: string) => {
      file = JSON.parse(json) as Record<string, string>;
      return Promise.resolve({ success: true });
    },
    lookForFile: (path: string) => leadsTo(path),
  });
  return {
    words: await import('@/words/stores'),
    recent: await import('./recent-documents'),
  };
}

const stored = () => readRecent(file[RECENT_KEY] ?? null).documents;
const closed = () => window.bineye.beforeClose?.();

beforeEach(() => {
  file = {};
  leadsTo = path => Promise.resolve({ success: true, path });
});
afterEach(() => {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
  delete (window as { lookForFile?: unknown }).lookForFile;
});

it('holds a file opened and a file saved, and is written before the window closes', async () => {
  const { words } = await page();
  words.openDocument(createEmptyDocument(), { name: 'a.bineye', path: '/work/a.bineye' });
  words.markSaved({ name: 'b.bineye', path: '/work/b.bineye' });
  await closed();
  expect(stored().map(({ path, tool }) => [path, tool])).toEqual([
    ['/work/b.bineye', 'words'],
    ['/work/a.bineye', 'words'],
  ]);
  expect(Object.keys(stored()[0]).sort()).toEqual(['at', 'id', 'path', 'tool']);
});

it('holds no example, no untitled document, and not what a start brings back', async () => {
  const first = await page();
  first.words.openExampleDocument(createEmptyDocument());
  first.words.newDocument();
  await closed();
  expect(stored()).toEqual([]);

  first.words.openDocument(createEmptyDocument(), { name: 'a.bineye', path: '/work/a.bineye' });
  await closed();
  file = { ...file, [RECENT_KEY]: '' };
  const { words } = await page();
  expect(words.useViewStateStore.getState().file?.path).toBe('/work/a.bineye');
  await closed();
  expect(stored()).toEqual([]);
});

it('knows one file by where its path leads, and by the path alone when nothing says it', async () => {
  leadsTo = path => Promise.resolve({ success: true, path: path.toLowerCase() });
  const { recent } = await page();
  recent.noteRecent('words', '/work/a.bineye');
  recent.noteRecent('bitsmixer', '/WORK/A.bineye');
  await recent.recentNoted();
  expect(recent.recentList().documents.map(({ path }) => path)).toEqual(['/WORK/A.bineye']);

  leadsTo = () => Promise.reject(new Error('no'));
  recent.noteRecent('words', '/work/b.bineye');
  await recent.recentNoted();
  expect(recent.recentList().documents.map(({ path }) => path)).toEqual([
    '/work/b.bineye',
    '/WORK/A.bineye',
  ]);
});

it('notes by the path alone what still waits for a look as the window closes, and looks again after', async () => {
  const { recent } = await page();
  leadsTo = () => new Promise(() => undefined);
  for (const name of ['a', 'b', 'c']) recent.noteRecent('words', `/work/${name}`);
  const started = Date.now();
  await closed();
  expect(Date.now() - started).toBeLessThan(1000);
  expect(stored().map(({ path }) => path)).toEqual(['/work/c', '/work/b', '/work/a']);

  leadsTo = path => Promise.resolve({ success: true, path: path.toUpperCase() });
  recent.noteRecent('words', '/work/d');
  await recent.recentNoted();
  expect(recent.recentList().documents[0].file).toBe('/WORK/D');
}, 15_000);

it('marks a file as missing only when the system says it’s gone, and asks once while it waits', async () => {
  const { recent } = await page();
  for (const name of ['a', 'b', 'c']) recent.noteRecent('words', `/work/${name}`);
  await recent.recentNoted();
  const asked: string[] = [];
  let wake: () => void = () => undefined;
  leadsTo = path => {
    asked.push(path);
    if (path.endsWith('a')) return new Promise(done => (wake = () => done({ success: true })));
    return Promise.resolve({
      success: false,
      error: path.endsWith('b') ? 'file-not-found' : 'file-read-failed',
    });
  };
  const { documents } = recent.recentList();
  void recent.lookForRecent(documents);
  const all = recent.lookForRecent(documents);
  expect(asked).toHaveLength(3);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  expect(documents.filter(recent.isMissing).map(({ path }) => path)).toEqual(['/work/b']);
  wake();
  await all;
  expect(documents.filter(recent.isMissing)).toHaveLength(1);
});
