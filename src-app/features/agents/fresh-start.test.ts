/**
 * A window an agent's server started: it keeps its documents in a place of its own, since the last
 * session may be the only copy of something unsaved, and what it leaves there comes back
 */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { parseSession, SESSION_KEY } from '@shared/format/session';
import { BM_SESSION_KEY } from '@features/tools/bitsmixer/features/document/session-record';

const OWN = `${SESSION_KEY}.agent.w1`;
let file: Record<string, string>;
let others: string[] | null;

/** A page's load, over the storage file as it is: a window's start, or its reload */
async function page(fresh: string | null = 'w1') {
  jest.resetModules();
  window.bineye = {
    backend: { implementation: 'cpp', msPackageName: null, installKind: null },
    args: { error: null, filePath: null, ...(fresh === null ? {} : { fresh }) },
    storage: { ...file },
    otherWindows: () => others,
    readStorage: () => ({ status: 'changed', storage: { ...file }, stamp: 'now' }),
  };
  window.writeStorage = json => {
    file = JSON.parse(json) as Record<string, string>;
    return Promise.resolve({ success: true });
  };
  return import('@/words/stores');
}
type Words = Awaited<ReturnType<typeof page>>;

const open = (words: Words, name: string, unsaved = true) =>
  words.openDocument(createEmptyDocument(), { name }, { unsaved });
const shown = (words: Words) => words.useViewStateStore.getState().file?.name ?? null;
const stored = (key: string) => {
  const read = key in file ? parseSession(file[key]) : null;
  return read?.success ? (read.session.view.file?.name ?? null) : null;
};

/** The user's own window, with a document left as it was */
async function leftByUser(unsaved: boolean) {
  const words = await page(null);
  open(words, 'mine.words.bineye', unsaved);
  await words.flushSession();
}

beforeEach(() => {
  file = {};
  others = [];
});
afterEach(() => {
  delete (window as Partial<Window>).bineye;
  delete window.writeStorage;
});

it('opens with none of the last session’s documents, and keeps its unsaved one stored', async () => {
  await leftByUser(true);
  const words = await page();
  expect(shown(words)).toBeNull();
  open(words, 'agent.words.bineye');
  await words.flushSession();
  expect([stored(SESSION_KEY), stored(OWN)]).toEqual(['mine.words.bineye', 'agent.words.bineye']);
});

it('brings back its own document at a reload, not the last session’s', async () => {
  await leftByUser(true);
  const words = await page();
  open(words, 'agent.words.bineye');
  await words.flushSession();
  expect(shown(await page())).toBe('agent.words.bineye');
});

it('starts empty after a crash, and leaves the other session', async () => {
  await leftByUser(true);
  const words = await page();
  open(words, 'agent.words.bineye');
  await words.flushSession();
  await words.startEmptyAfterCrash();
  expect(shown(await page())).toBeNull();
  expect(stored(SESSION_KEY)).toBe('mine.words.bineye');
  expect(Object.keys(file).filter(key => key.includes('.crashed.'))).toHaveLength(1);
});

it('writes its own session over one whose document is in a file, once it has a document', async () => {
  await leftByUser(false);
  const words = await page();
  words.newDocument();
  await words.flushSession();
  expect(stored(SESSION_KEY)).toBe('mine.words.bineye');
  open(words, 'agent.words.bineye');
  await words.flushSession();
  expect(stored(SESSION_KEY)).toBe('agent.words.bineye');
});

it('leaves the shared place to another BinEye that runs', async () => {
  await leftByUser(false);
  others = ['w2'];
  const words = await page();
  open(words, 'agent.words.bineye');
  await words.flushSession();
  expect([stored(SESSION_KEY), stored(OWN)]).toEqual(['mine.words.bineye', 'agent.words.bineye']);
  others = [];
  words.addSheet('number');
  await words.flushSession();
  expect(stored(SESSION_KEY)).toBe('agent.words.bineye');
});

it('never writes over work another window has put there since', async () => {
  const words = await page();
  open(words, 'agent.words.bineye');
  await words.flushSession();
  const mine = file;
  file = {};
  await leftByUser(true);
  file = { ...mine, [SESSION_KEY]: file[SESSION_KEY] };
  const again = await page();
  again.addSheet('number');
  await again.flushSession();
  expect([stored(SESSION_KEY), stored(OWN)]).toEqual(['mine.words.bineye', 'agent.words.bineye']);
});

it('leaves what a later start of BinEye brings back, once nothing unsaved stands there', async () => {
  await leftByUser(true);
  const words = await page();
  open(words, 'agent.words.bineye');
  await words.flushSession();

  // It still runs, then it's gone and the user's own work is unsaved still
  others = ['w1'];
  expect(shown(await page(null))).toBe('mine.words.bineye');
  others = [];
  const own = await page(null);
  expect(shown(own)).toBe('mine.words.bineye');
  expect(stored(OWN)).toBe('agent.words.bineye');
  own.closeDocument();
  await own.flushSession();

  const last = await page(null);
  expect(shown(last)).toBe('agent.words.bineye');
  await last.flushSession();
  expect(file).not.toHaveProperty([OWN]);
});

it('has a place for a BitsMixer document, where another window would open the last one', async () => {
  const record = JSON.stringify({ docId: 'd', name: 'mine', path: null, dirty: true, work: true });
  for (const fresh of ['w1', null]) {
    file = { [BM_SESSION_KEY]: record };
    await page(fresh);
    const { markLoad } = await import('@utils/load-marks');
    markLoad('react-commit');
    const { placeFor } = await import('./open-documents');
    expect(placeFor('bitsmixer')).toBe(fresh ? 'free' : 'taken');
  }
});
