import {
  LIBRARY_REMOVED_MS,
  libraryFileText,
  removedName,
  removedStamp,
} from '@shared/format/bitsmixer';
import { LibraryStore, parseLibraryOp } from '@shared/tools/bitsmixer/library/store';
import {
  memoryFolder,
  memoryLock,
  testChain,
  testChainId,
} from '@shared/tools/bitsmixer/library/test-support';
import { desktopLibraryBackend } from './desktop-library';
import { Library, type LibraryChange } from './library';
import { vscodeLibraryBackend } from './vscode-library';
import { persistAnswerOf, webLibraryBackend, type LibraryChannel } from './web-library';

// VS Code's page talks to the extension through vscode-host: here, to a store in memory
const vscodeBus = {
  store: null as LibraryStore | null,
  listeners: new Set<(e: { type: 'bmEvent'; event: string }) => void>(),
};
jest.mock('@/bitsmixer/features/document/vscode-host', () => ({
  request: async (r: { op: string; call: unknown }) => {
    const op = parseLibraryOp(r.call);
    if (r.op !== 'library' || !op || !vscodeBus.store) throw new Error('bad request');
    const reply = await vscodeBus.store.run(op);
    // The extension tells every editor of its window once a change is written
    if (reply.ok && ['write', 'remove', 'restore', 'deleteRemoved'].includes(op.action))
      for (const fn of [...vscodeBus.listeners]) fn({ type: 'bmEvent', event: 'library' });
    return { reply };
  },
  onEvent: (fn: (e: { type: 'bmEvent'; event: string }) => void) => {
    vscodeBus.listeners.add(fn);
    return () => vscodeBus.listeners.delete(fn);
  },
}));

const id1 = testChainId(1);
const id2 = testChainId(2);
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 9, 0, 0, 0);

/** The tabs of one origin: every channel made hears every other one's messages */
function channelBus(): () => LibraryChannel {
  const all = new Set<LibraryChannel>();
  return () => {
    const ch: LibraryChannel = {
      onmessage: null,
      postMessage(message) {
        for (const other of all)
          if (other !== ch) other.onmessage?.({ data: message } as MessageEvent);
      },
    };
    all.add(ch);
    return ch;
  };
}

function webTabs(clock: () => number = () => T0) {
  const folder = memoryFolder();
  const lock = memoryLock();
  const channel = channelBus();
  const tab = () => new Library(webLibraryBackend({ folder, lock, channel, storage: null }), clock);
  return { folder, tab };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function changes(library: Library): LibraryChange[] {
  const seen: LibraryChange[] = [];
  library.onChange(c => seen.push(c));
  return seen;
}

/** The revision token a library holds for a chain now */
async function tokenOf(lib: Library, id: string): Promise<string> {
  const e = await lib.read(id);
  if (!e?.revision) throw new Error(`no revision for ${id}`);
  return e.revision;
}
const TOKEN = expect.stringMatching(/^r-[0-9a-f]{32}$/);

/**
 * Scenario 7's race: window C reads a chain; window A removes it and adds it again; C's write from
 * what it read is refused, and A's chain stays
 */
async function scenario7(a: Library, c: Library): Promise<void> {
  await a.write(id1, { chain: testChain(1, 'Original'), uses: [] }, null);
  const readByC = await tokenOf(c, id1);
  expect(await a.remove(id1, await tokenOf(a, id1))).toMatchObject({ ok: true });
  const again = await a.write(id1, { chain: testChain(1, 'Added again', 'again'), uses: [] }, null);
  expect(again.ok).toBe(true);
  const r = await c.write(id1, { chain: testChain(1, 'From C', 'c'), uses: [] }, readByC);
  expect(r).toMatchObject({ ok: false, code: 'changed', current: { ok: true } });
  const now = await c.read(id1);
  expect(now?.ok && now.chain.card.name).toBe('Added again');
}

const content = (n: number, variant?: string) => ({
  chain: testChain(n, undefined, variant),
  uses: [],
});

describe('the page API (the web backend over a folder in memory)', () => {
  test('write, list, read: entries through the format’s checks', async () => {
    const lib = webTabs().tab();
    const r = await lib.write(id1, content(1), null);
    expect(r).toMatchObject({ ok: true, entry: { id: id1, ok: true, revision: TOKEN } });
    const listed = await lib.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: id1, ok: true, revision: TOKEN });
    expect(await lib.read(id1)).toMatchObject({ ok: true, revision: listed[0].revision });
    expect(await lib.read(id2)).toBeNull();
  });

  test('a file that can’t be read: listed with its words, and a write to it refused', async () => {
    const { folder, tab } = webTabs();
    const lib = tab();
    folder.files.set(`chains/${id1}.json`, '{"tool":"bitsmixer-library","version":9}');
    const [entry] = await lib.list();
    expect(entry).toMatchObject({
      id: id1,
      ok: false,
      reason: { key: 'tools.bitsmixer.library.file.newerVersion', values: { version: 9 } },
    });
    expect(await lib.write(id1, content(1), null)).toMatchObject({
      ok: false,
      code: 'unreadable',
      current: { ok: false },
    });
    expect(folder.files.get(`chains/${id1}.json`)).toBe('{"tool":"bitsmixer-library","version":9}');
  });

  test('a write that would make an unreadable file is refused here, before the host', async () => {
    const { folder, tab } = webTabs();
    const lib = tab();
    const r = await lib.write(id2, content(1), null);
    expect(r).toMatchObject({ ok: false, code: 'invalid' });
    expect(folder.files.size).toBe(0);
  });

  test('two tabs, one chain: the second write is told it changed, with the first’s', async () => {
    const { tab } = webTabs();
    const a = tab();
    const b = tab();
    await a.write(id1, content(1), null);
    const readByB = (await b.read(id1))?.revision ?? null;
    const readByA = (await a.read(id1))?.revision ?? null;
    expect(readByA).toEqual(TOKEN);
    expect(readByB).toBe(readByA);
    expect(await a.write(id1, content(1, 'from a'), readByA)).toMatchObject({
      ok: true,
    });
    const r = await b.write(id1, content(1, 'from b'), readByB);
    expect(r).toMatchObject({ ok: false, code: 'changed', current: { ok: true, revision: TOKEN } });
    expect(r.ok === false && r.code === 'changed' && r.current?.revision).not.toBe(readByB);
    if (!r.ok && r.code === 'changed' && r.current?.ok)
      expect(r.current.chain.hash).toBe(testChain(1, undefined, 'from a').hash);
  });

  test('scenario 7 in two tabs: a stale write after a remove and a re-add is refused', async () => {
    const { tab } = webTabs();
    await scenario7(tab(), tab());
  });

  test('two tabs, two chains: both succeed', async () => {
    const { tab } = webTabs();
    const [ra, rb] = await Promise.all([
      tab().write(id1, content(1), null),
      tab().write(id2, content(2), null),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
  });

  test('a write in one tab is news in the other at once', async () => {
    const { tab } = webTabs();
    const a = tab();
    const b = tab();
    await b.list();
    const seenA = changes(a);
    const seenB = changes(b);
    await a.write(id1, content(1), null);
    await settle();
    await settle();
    expect(seenA).toEqual([{ from: 'here' }]);
    expect(seenB).toEqual([{ from: 'elsewhere' }]);
    expect((await b.list()).map(e => e.id)).toEqual([id1]);
  });
});

describe('Removed, with an injected clock', () => {
  test('remove: listed with its time and when it goes; restore brings it back', async () => {
    let now = T0;
    const lib = webTabs(() => now).tab();
    await lib.write(id1, content(1), null);
    now = T0 + 5_000;
    const r = await lib.remove(id1, await tokenOf(lib, id1));
    expect(r).toEqual({ ok: true, name: removedName(id1, removedStamp(T0 + 5_000)) });
    expect(await lib.list()).toEqual([]);
    const [removed] = await lib.listRemoved();
    expect(removed).toMatchObject({
      id: id1,
      removedAt: T0 + 5_000,
      deleteAt: T0 + 5_000 + LIBRARY_REMOVED_MS,
      entry: { ok: true, revision: TOKEN },
    });
    expect(await lib.restore(removed.name)).toMatchObject({
      ok: true,
      entry: { id: id1, ok: true, revision: TOKEN },
    });
    expect(await lib.listRemoved()).toEqual([]);
  });

  test('deleted after 30 days, at the next library open; kept a millisecond before', async () => {
    const folderAt = memoryFolder();
    const lock = memoryLock();
    const open = (now: number) =>
      new Library(
        webLibraryBackend({
          folder: folderAt,
          lock,
          storage: null,
          channel: () => null,
          now: () => now,
        }),
        () => now
      );
    const first = open(T0);
    await first.write(id1, content(1), null);
    await first.write(id2, content(2), null);
    await first.remove(id1, await tokenOf(first, id1));
    const later = open(T0 + 10 * DAY);
    await later.remove(id2, await tokenOf(later, id2));
    // Day 30 less a millisecond: both kept
    expect((await open(T0 + LIBRARY_REMOVED_MS - 1).listRemoved()).map(r => r.id)).toEqual([
      id2,
      id1,
    ]);
    // An open page doesn't delete again until it's opened again
    const stillOpen = open(T0 + LIBRARY_REMOVED_MS - 1);
    await stillOpen.list();
    // Day 30: the first goes at the next open, the second stays (removed 10 days later)
    expect((await open(T0 + LIBRARY_REMOVED_MS).listRemoved()).map(r => r.id)).toEqual([id2]);
    expect([...folderAt.files.keys()].filter(k => k.startsWith('removed/'))).toEqual([
      `removed/${removedName(id2, removedStamp(T0 + 10 * DAY))}`,
    ]);
    expect((await stillOpen.listRemoved()).map(r => r.id)).toEqual([id2]);
    expect(await open(T0 + 10 * DAY + LIBRARY_REMOVED_MS).listRemoved()).toEqual([]);
  });

  test('restore while the library has the chain again: exists, with what it holds', async () => {
    let now = T0;
    const lib = webTabs(() => now).tab();
    await lib.write(id1, content(1), null);
    await lib.remove(id1, await tokenOf(lib, id1));
    now += 1;
    await lib.write(id1, content(1, 'again'), null);
    const [removed] = await lib.listRemoved();
    expect(await lib.restore(removed.name)).toMatchObject({
      ok: false,
      code: 'exists',
      current: { id: id1, ok: true },
    });
  });
});

describe('persistent storage (the web)', () => {
  test('asked at the first write only, and its answer kept', async () => {
    const storage = {
      persisted: jest.fn(() => Promise.resolve(false)),
      persist: jest.fn(() => Promise.resolve(true)),
    };
    const lib = new Library(
      webLibraryBackend({
        folder: memoryFolder(),
        lock: memoryLock(),
        channel: () => null,
        storage,
      })
    );
    await lib.list();
    expect(storage.persist).not.toHaveBeenCalled();
    await lib.write(id1, content(1), null);
    await lib.write(id1, content(1, 'b'), await tokenOf(lib, id1));
    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(persistAnswerOf()).toEqual({ persisted: true, asked: true });
  });

  test('not asked when the storage is persistent already', async () => {
    const storage = {
      persisted: jest.fn(() => Promise.resolve(true)),
      persist: jest.fn(() => Promise.resolve(true)),
    };
    const lib = new Library(
      webLibraryBackend({
        folder: memoryFolder(),
        lock: memoryLock(),
        channel: () => null,
        storage,
      })
    );
    await lib.write(id1, content(1), null);
    expect(storage.persist).not.toHaveBeenCalled();
    expect(persistAnswerOf()).toEqual({ persisted: true, asked: false });
  });
});

describe('the desktop backend against a fake host', () => {
  /** Windows of one app data folder: each its own `__bmDocFile`, answering as the host does */
  function desktopWindows() {
    const folder = memoryFolder();
    const lock = memoryLock();
    const calls: string[] = [];
    const win = () => {
      const store = new LibraryStore(folder, lock);
      const w = new EventTarget() as Window & typeof globalThis;
      const doc = new EventTarget() as Document;
      Object.assign(doc, { visibilityState: 'visible' });
      Object.assign(w, {
        document: doc,
        __bmDocFile: async (req: Record<string, unknown>) => {
          calls.push(String(req.action));
          const op = parseLibraryOp(req);
          if (req.op !== 'library' || !op) return { ok: false, error: { code: 'bad-command' } };
          return { ok: true, reply: await store.run(op) };
        },
      });
      return { w, library: new Library(desktopLibraryBackend(w), () => T0) };
    };
    return { win, calls, folder };
  }

  test('two windows, one chain: one wins, the other is told it changed', async () => {
    const { win } = desktopWindows();
    const a = win().library;
    const b = win().library;
    await a.write(id1, content(1), null);
    const read = await tokenOf(a, id1);
    const [ra, rb] = await Promise.all([
      a.write(id1, content(1, 'a'), read),
      b.write(id1, content(1, 'b'), read),
    ]);
    expect([ra.ok, rb.ok].sort()).toEqual([false, true]);
    const loser = ra.ok ? rb : ra;
    expect(loser).toMatchObject({ ok: false, code: 'changed', current: { revision: TOKEN } });
  });

  test('scenario 7 in two windows: a stale write after a remove and a re-add is refused', async () => {
    const { win } = desktopWindows();
    await scenario7(win().library, win().library);
  });

  test('two windows, two chains: both succeed', async () => {
    const { win } = desktopWindows();
    const [ra, rb] = await Promise.all([
      win().library.write(id1, content(1), null),
      win().library.write(id2, content(2), null),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
  });

  test('a window reads the library again before every write, and when it’s focused', async () => {
    const { win, calls } = desktopWindows();
    const a = win();
    const b = win();
    await b.library.list();
    const seen = changes(b.library);
    const from = calls.length;
    await a.library.write(id1, content(1), null);
    // a's open, then the library read again, then the write (and the read after it)
    const made = calls.slice(from);
    expect(made.slice(made.indexOf('write') - 2, made.indexOf('write') + 1)).toEqual([
      'list',
      'listRemoved',
      'write',
    ]);
    expect(seen).toEqual([]);
    b.w.dispatchEvent(new Event('focus'));
    await settle();
    await settle();
    expect(seen).toEqual([{ from: 'elsewhere' }]);
  });

  test('a host refusal (not a library answer) is thrown', async () => {
    const w = Object.assign(new EventTarget(), {
      document: new EventTarget(),
      __bmDocFile: () =>
        Promise.resolve({ ok: false, error: { code: 'io', message: 'disk full' } }),
    }) as unknown as Window & typeof globalThis;
    await expect(new Library(desktopLibraryBackend(w)).list()).rejects.toThrow('disk full');
  });
});

describe('the VS Code backend against a fake extension', () => {
  beforeEach(() => {
    vscodeBus.store = new LibraryStore(memoryFolder(), memoryLock());
    vscodeBus.listeners.clear();
  });

  test('scenario 7 in two editors: a stale write after a remove and a re-add is refused', async () => {
    await scenario7(new Library(vscodeLibraryBackend()), new Library(vscodeLibraryBackend()));
  });

  test('two editors of one window: a write is news in the other at once', async () => {
    const a = new Library(vscodeLibraryBackend(), () => T0);
    const b = new Library(vscodeLibraryBackend(), () => T0);
    await b.list();
    const seenB = changes(b);
    await a.write(id1, content(1), null);
    await settle();
    await settle();
    expect(seenB).toEqual([{ from: 'elsewhere' }]);
  });

  test('a stale write: changed, with the current entry', async () => {
    const a = new Library(vscodeLibraryBackend(), () => T0);
    const b = new Library(vscodeLibraryBackend(), () => T0);
    await a.write(id1, content(1), null);
    const read = await tokenOf(b, id1);
    await a.write(id1, content(1, 'a'), read);
    expect(await b.write(id1, content(1, 'b'), read)).toMatchObject({
      ok: false,
      code: 'changed',
      current: { revision: TOKEN },
    });
  });

  test('remove and restore', async () => {
    const lib = new Library(vscodeLibraryBackend(), () => T0);
    await lib.write(id1, content(1), null);
    const r = await lib.remove(id1, await tokenOf(lib, id1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((await lib.listRemoved()).map(x => x.name)).toEqual([r.name]);
    expect(await lib.restore(r.name)).toMatchObject({ ok: true });
  });
});

test('the file a write makes is the format’s', async () => {
  const { folder, tab } = webTabs();
  await tab().write(id1, content(1), null);
  const text = folder.files.get(`chains/${id1}.json`) ?? '';
  const revision = (JSON.parse(text) as { revision: string }).revision;
  expect(revision).toEqual(TOKEN);
  expect(text).toBe(libraryFileText({ revision, chain: testChain(1), uses: [] }));
});
