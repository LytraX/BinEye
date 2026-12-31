/**
 * Pick files… and Locate…: which picked file is which link's, and what each host is asked. The
 * files are paths of a stand-in disk; the engine's part (open, the quick hash) is stood in for
 */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { rewrittenRef } from '@/bitsmixer/stores/history';
import { QUICK_WHOLE_BYTES } from './embed-limits';
import { focusCheck, locate, pickFiles, pickFolder, reload, resolveAll, resolveOne } from './links';
import * as vs from './vscode-host';

const mockDocs = {
  host: 'desktop',
  docId: 'test-doc',
  withoutEdits: (change: () => void) => change(),
};
jest.mock('./document', () => ({ documents: mockDocs }));
jest.mock('./vscode-host', () => ({ ...jest.requireActual('./vscode-host'), request: jest.fn() }));
const mockHandles = new Map<string, unknown>();
jest.mock('./web-storage', () => ({
  hasFilePickers: () => true,
  putLinkHandle: (_doc: string, id: string, _facts: unknown, handle: unknown) =>
    Promise.resolve(void mockHandles.set(id, handle)),
  getLinkHandle: (_doc: string, id: string) =>
    Promise.resolve(mockHandles.has(id) ? { handle: mockHandles.get(id), known: true } : null),
  removeEditorEntry: (name: string) => Promise.resolve(void mockEditor.delete(name)),
}));
const mockCopied: string[] = [];
/** VS Code: the files of the editor's folder */
const mockEditor = new Set<string>();
jest.mock('./vscode-pick', () => ({
  ...jest.requireActual('./vscode-pick'),
  copyPicked: (o: { path: string; name: string; token: string }) => {
    mockCopied.push(o.path);
    const copy = `copy-${o.name}`;
    mockEditor.add(copy);
    return Promise.resolve({ ...o, source: { name: o.path }, copy, vscodeFile: o.token });
  },
  copyPickedAgain: (picked: { copy: string }) => {
    const copy = `${picked.copy}-again`;
    mockEditor.add(copy);
    return Promise.resolve({ ...picked, copy });
  },
  copyOpened: (o: { token: string }, kind: string) => {
    const name = `${kind}-${o.token}`;
    mockEditor.add(name);
    return Promise.resolve({ handle: { name: o.token.replace('t:', '') }, name });
  },
}));

/** What each path holds */
const mockDisk = new Map<string, string>();
const mockOpened: string[] = [];
const mockClosed: string[] = [];
/** The files open now. A path has one opening, as the desktop's host does; a File or a handle has
 * one for each time it's opened: `a.bin`, `a.bin#2` */
const mockOpen = new Set<string>();
jest.mock('@/bitsmixer/engine/runtime', () => {
  const client = {
    openFile: (from: string | { name: string }) => {
      const name = typeof from === 'string' ? from : from.name;
      const held = mockDisk.get(name);
      if (held === undefined) return Promise.reject(new Error('gone'));
      const again = mockOpened.filter(o => o.split('#')[0] === name).length;
      const file = typeof from === 'string' || !again ? name : `${name}#${again + 1}`;
      mockOpened.push(file);
      mockOpen.add(file);
      return Promise.resolve({ file, size: held.length });
    },
    fileQuick: (file: string) =>
      Promise.resolve({ quick: `q:${mockDisk.get(file.split('#')[0])}` }),
    fileStamp: () => Promise.resolve('1'),
    closeFile: (file: string) => {
      mockClosed.push(file);
      mockOpen.delete(file);
      return Promise.resolve();
    },
  };
  return { runtime: { ensureClient: () => Promise.resolve(client) } };
});
const mockDocFile = jest.fn();
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  docFile: (_w: unknown, req: object) => mockDocFile(req) as unknown,
}));

const showOpenDialog = jest.fn();
const platform = jest.spyOn(navigator, 'platform', 'get');

/** A link whose file isn't found, that held `was` when it was made */
function link(id: string, name: string, was: string, more = {}) {
  useSourceStore.getState().put(id, {
    ref: {
      ...{ id, kind: 'file' as const, kindVersion: 1, mode: 'linked' as const, name },
      ...{ follow: 'snapshot' as const, ...more },
      fingerprint: { size: was.length, mtime: null, quick: `q:${was}`, content: null },
    },
    state: 'missing',
    size: was.length,
    value: null,
  });
}

/** Each link: the file it has now, and whether it's said to be another */
const now = () =>
  Object.fromEntries(
    Object.entries(useSourceStore.getState().sources).map(([id, s]) => [
      id,
      s.state === 'ready'
        ? [(s.value as { file: string }).file, s.detail].filter(Boolean).join(' ')
        : s.state,
    ])
  );

/** The files the links that are ready read, which must be all that is open */
const read = () =>
  Object.values(useSourceStore.getState().sources).flatMap(s =>
    s.state === 'ready' ? [(s.value as { file: string }).file] : []
  );

const picks = (...paths: string[]) =>
  showOpenDialog.mockResolvedValue({ success: true, path: paths[0], paths });

beforeEach(() => {
  Object.assign(globalThis, { TextDecoder, TextEncoder, showOpenDialog });
  mockDocs.host = 'desktop';
  platform.mockReturnValue('Win32');
  useSourceStore.getState().reset();
  mockDisk.clear();
  mockHandles.clear();
  mockEditor.clear();
  mockOpen.clear();
  for (const list of [mockOpened, mockClosed, mockCopied]) list.length = 0;
  showOpenDialog.mockReset();
  mockDocFile.mockReset().mockResolvedValue({});
  for (const [path, held] of [
    ['C:/new/a.bin', 'aaa'],
    ['C:/new/B.BIN', 'bbb'],
    ['C:/new/c.bin', 'other'],
    ['C:/one/same.bin', 'first'],
    ['C:/two/same.bin', 'second'],
    ['C:/new/else.bin', 'zzz'],
  ])
    mockDisk.set(path, held);
});

it('gives each link the file of its name, one of other contents too, and leaves the rest', async () => {
  link('a', 'a.bin', 'aaa');
  link('b', 'b.bin', 'bbb');
  link('c', 'c.bin', 'ccc');
  link('d', 'd.bin', 'ddd');
  picks('C:/new/a.bin', 'C:/new/B.BIN', 'C:/new/c.bin', 'C:/new/else.bin');
  expect(await pickFiles(['a', 'b', 'c', 'd'])).toEqual({ found: 3 });
  expect(showOpenDialog).toHaveBeenCalledWith('All Files', '*.*', undefined, true);
  expect(now()).toEqual({
    a: 'C:/new/a.bin',
    b: 'C:/new/B.BIN',
    c: 'C:/new/c.bin different',
    d: 'missing',
  });
  // The one that is no link's is closed again, and not approved for the document
  expect([...mockOpen]).not.toContain('C:/new/else.bin');
  const approved = mockDocFile.mock.calls.flatMap(([r]: [{ op: string; path: string }]) =>
    r.op === 'linkCreated' ? [r.path] : []
  );
  expect(approved).toEqual(['C:/new/a.bin', 'C:/new/B.BIN', 'C:/new/c.bin']);
});

it('minds the case of a name where the system does', async () => {
  platform.mockReturnValue('Linux x86_64');
  link('b', 'b.bin', 'was');
  picks('C:/new/B.BIN');
  expect(await pickFiles(['b'])).toEqual({ found: 0 });
  expect(now()).toEqual({ b: 'missing' });
});

describe('two links of one name', () => {
  beforeEach(() => {
    link('one', 'same.bin', 'first');
    link('two', 'same.bin', 'second');
  });

  it('take the files they had', async () => {
    picks('C:/two/same.bin', 'C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 2 });
    expect(now()).toEqual({ one: 'C:/one/same.bin', two: 'C:/two/same.bin' });
  });

  it('leave a file that is neither’s', async () => {
    mockDisk.set('C:/one/same.bin', 'third');
    picks('C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 0 });
    expect(now()).toEqual({ one: 'missing', two: 'missing' });
    expect(mockClosed).toEqual(['C:/one/same.bin']);
  });

  it('leave a file of their size when neither has a fingerprint to compare', async () => {
    for (const id of ['one', 'two']) {
      link(id, 'same.bin', 'first');
      const { ref } = useSourceStore.getState().sources[id];
      Object.assign((ref as { fingerprint: object }).fingerprint, { quick: null });
    }
    picks('C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 0 });
  });

  it('keep the file open that a third link reads', async () => {
    link('three', 'same.bin', 'third');
    mockDisk.set('C:/three/same.bin', 'third');
    picks('C:/three/same.bin');
    expect(await pickFiles(['three'])).toEqual({ found: 1 });
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 0 });
    expect([...mockOpen]).toEqual(['C:/three/same.bin']);
  });
});

describe('two links of one file', () => {
  beforeEach(() => {
    link('one', 'same.bin', 'first');
    link('two', 'same.bin', 'first');
  });

  const remove = (id: string) => useSourceStore.getState().remove(id);

  it('both take it on the desktop, whose host has one opening of a path', async () => {
    picks('C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 2 });
    expect(now()).toEqual({ one: 'C:/one/same.bin', two: 'C:/one/same.bin' });
    expect(mockClosed).toEqual([]);
    // A reload is a new opening, and leaves the other link's
    mockDocFile.mockImplementation((r: { op: string }) => {
      if (r.op !== 'resolve') return Promise.resolve({});
      mockDisk.set('f9', 'first');
      return Promise.resolve({ state: 'ready', file: 'f9', size: 5 });
    });
    await reload('one');
    expect(now()).toEqual({ one: 'f9', two: 'C:/one/same.bin' });
    remove('one');
    expect([...mockOpen]).toEqual(read());
  });

  it('take the first picked of two copies', async () => {
    mockDisk.set('C:/two/same.bin', 'first');
    picks('C:/two/same.bin', 'C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 2 });
    expect(now()).toEqual({ one: 'C:/two/same.bin', two: 'C:/two/same.bin' });
    expect([...mockOpen]).toEqual(['C:/two/same.bin']);
  });

  it('each open it on the web, and the compare’s opening closes', async () => {
    mockDocs.host = 'web';
    mockDisk.set('same.bin', 'first');
    const handle = { getFile: () => Promise.resolve(new File(['first'], 'same.bin')) };
    Object.assign(window, { showOpenFilePicker: () => Promise.resolve([handle]) });
    try {
      expect(await pickFiles(['one', 'two'])).toEqual({ found: 2 });
    } finally {
      Reflect.deleteProperty(window, 'showOpenFilePicker');
    }
    expect(now()).toEqual({ one: 'same.bin#2', two: 'same.bin#3' });
    expect([...mockOpen]).toEqual(read());
    expect([...mockHandles.keys()]).toEqual(['one', 'two']);
    await reload('one');
    expect(now()).toEqual({ one: 'same.bin#4', two: 'same.bin#3' });
    remove('one');
    expect(mockOpen).toContain(read()[0]);
  });

  it('each have a copy of it in VS Code', async () => {
    mockDocs.host = 'vscode';
    const path = 'C:/one/same.bin';
    const file = { token: `t:${path}`, path, name: 'same.bin', mtime: '', size: 5 };
    const asked = jest
      .mocked(vs.request)
      .mockImplementation(req =>
        Promise.resolve(
          req.op === 'pick'
            ? { files: [file] }
            : req.op === 'resolve'
              ? { state: 'ready', token: file.token, size: 5 }
              : {}
        )
      );
    asked.mockClear();
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 2 });
    expect(now()).toEqual({ one: path, two: `${path}#2` });
    expect([...mockOpen]).toEqual(read());
    expect([...mockEditor]).toEqual(['copy-same.bin', 'copy-same.bin-again']);
    expect(mockCopied).toEqual([path]);
    // A reload closes the link's own copy and removes it, and the other link's stays
    await reload('one');
    expect(now()).toEqual({ one: `${path}#3`, two: `${path}#2` });
    expect([...mockOpen].sort()).toEqual(read().sort());
    expect([...mockEditor]).toEqual(['copy-same.bin-again', `link-t:${path}`]);
    remove('one');
    expect(mockOpen).toContain(read()[0]);
  });
});

describe('a file that was renamed', () => {
  it('goes to every link that had it, by its contents', async () => {
    link('one', 'was.bin', 'zzz');
    link('two', 'was.bin', 'zzz');
    link('a', 'a.bin', 'aaa');
    picks('C:/new/else.bin', 'C:/new/a.bin');
    expect(await pickFiles(['one', 'two', 'a'])).toEqual({ found: 3 });
    expect(now()).toEqual({ one: 'C:/new/else.bin', two: 'C:/new/else.bin', a: 'C:/new/a.bin' });
    // The node says the name the file has now
    const { one } = useSourceStore.getState().sources;
    expect(one.ref).toMatchObject({ name: 'else.bin' });
  });

  it('isn’t taken for the link’s by its size alone', async () => {
    link('one', 'was.bin', 'yyy');
    link('two', 'was.bin', 'zzz');
    const { ref } = useSourceStore.getState().sources.two;
    Object.assign((ref as { fingerprint: object }).fingerprint, { quick: null });
    picks('C:/new/else.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 0 });
    expect([...mockOpen]).toEqual([]);
  });
});

it('finds a link by the name of the file it was last pointed at too', async () => {
  link('a', 'old.bin', 'aaa', { path: { absolute: 'D:\\was\\a.bin', platform: 'windows' } });
  picks('C:/new/a.bin');
  expect(await pickFiles(['a'])).toEqual({ found: 1 });
});

it('changes nothing when the dialog is cancelled', async () => {
  link('a', 'a.bin', 'aaa');
  showOpenDialog.mockResolvedValue({ success: false, error: 'user-cancelled' });
  expect(await pickFiles(['a'])).toBeNull();
  expect(now()).toEqual({ a: 'missing' });
});

describe('Pick folder…', () => {
  const showFolderDialog = jest.fn();
  /** What the host sees of the disk: the folders that were given to it */
  let given: string[];

  beforeEach(() => {
    Object.assign(globalThis, { showFolderDialog });
    given = [];
    showFolderDialog.mockReset().mockImplementation(() => {
      given.push('/home/lab/work');
      return Promise.resolve({ success: true, path: '/home/lab/work' });
    });
    mockDocFile.mockImplementation((req: { ref?: { path: { absolute: string } } }) => {
      if (!req.ref) return Promise.resolve({ exists: true, size: 1 });
      const path = req.ref.path.absolute;
      return Promise.resolve(
        given.some(folder => path.startsWith(`${folder}/`))
          ? { state: 'ready', file: path, size: mockDisk.get(path)?.length, path, real: path }
          : { state: 'missing', tried: [path] }
      );
    });
    for (const [id, path] of [
      ['a', '/home/lab/work/data/a.bin'],
      ['b', '/home/lab/work/more/b.bin'],
      ['c', '/srv/c.bin'],
    ]) {
      mockDisk.set(path, id);
      link(id, `${id}.bin`, id, { path: { absolute: path, platform: 'posix' } });
    }
  });

  it('starts where all of them are, and brings back each that is in the folder', async () => {
    expect(await pickFolder(['a', 'b'])).toEqual({ found: 2 });
    expect(showFolderDialog).toHaveBeenCalledWith('/home/lab/work');
    expect(now()).toEqual({
      a: '/home/lab/work/data/a.bin',
      b: '/home/lab/work/more/b.bin',
      c: 'missing',
    });
  });

  it('says how many are elsewhere', async () => {
    expect(await pickFolder(['a', 'b', 'c'])).toEqual({ found: 2 });
    expect(showFolderDialog).toHaveBeenCalledWith('');
  });

  it('changes nothing when the dialog is cancelled', async () => {
    showFolderDialog.mockResolvedValue({ success: false });
    expect(await pickFolder(['a', 'b'])).toBeNull();
    expect(now()).toEqual({ a: 'missing', b: 'missing', c: 'missing' });
  });
});

it('takes one file of any name for Locate…', async () => {
  link('a', 'a.bin', 'aaa');
  showOpenDialog.mockResolvedValue({ success: true, path: 'C:/new/else.bin' });
  await locate('a');
  expect(showOpenDialog).toHaveBeenCalledWith('All Files', '*.*', undefined, false);
  expect(now()).toEqual({ a: 'C:/new/else.bin different' });
});

it('keeps the reference that the undo steps know when the same file is picked again', async () => {
  link('a', 'a.bin', 'aaa');
  picks('C:/new/a.bin');
  await locate('a');
  const { ref } = useSourceStore.getState().sources.a;
  await locate('a');
  expect(useSourceStore.getState().sources.a.ref).toBe(ref);
});

it('keeps the file given while the old place was looked at', async () => {
  link('a', 'a.bin', 'aaa');
  let answer!: (r: object) => void;
  mockDocFile.mockImplementation((r: { op: string }) =>
    r.op === 'resolve' ? new Promise(resolve => (answer = resolve)) : Promise.resolve({})
  );
  const looked = resolveOne('a');
  picks('C:/new/a.bin');
  await pickFiles(['a']);
  answer({ state: 'missing' });
  await looked;
  expect(now()).toEqual({ a: 'C:/new/a.bin' });
  await focusCheck();
});

it('asks the browser for several files, and keeps their handles', async () => {
  mockDocs.host = 'web';
  link('a', 'a.bin', 'aaa');
  link('b', 'b.bin', 'bbbb');
  mockDisk.set('a.bin', 'aaa').set('x.bin', 'x');
  const handle = (name: string) => ({
    getFile: () => Promise.resolve(new File([mockDisk.get(name) as string], name)),
  });
  const handles = [handle('a.bin'), handle('x.bin')];
  const showOpenFilePicker = jest.fn(() => Promise.resolve(handles));
  Object.assign(window, { showOpenFilePicker });
  try {
    expect(await pickFiles(['a', 'b'])).toEqual({ found: 1 });
  } finally {
    Reflect.deleteProperty(window, 'showOpenFilePicker');
  }
  expect(showOpenFilePicker).toHaveBeenCalledWith({ multiple: true });
  expect(now()).toEqual({ a: 'a.bin', b: 'missing' });
  expect([...mockHandles]).toEqual([['a', handles[0]]]);
});

it('links the other files when the browser can’t read one, and says so when it reads none', async () => {
  mockDocs.host = 'web';
  link('a', 'a.bin', 'aaaa');
  link('b', 'b.bin', 'bbb');
  mockDisk.set('b.bin', 'bbb');
  const gone = { getFile: () => Promise.reject(new Error('gone')) };
  const held = { getFile: () => Promise.resolve(new File(['bbb'], 'b.bin')) };
  const showOpenFilePicker = jest.fn().mockResolvedValueOnce([gone, held]);
  Object.assign(window, { showOpenFilePicker });
  try {
    expect(await pickFiles(['a', 'b'])).toEqual({ found: 1 });
    expect(now()).toEqual({ a: 'missing', b: 'b.bin' });
    showOpenFilePicker.mockResolvedValueOnce([gone]);
    expect(await pickFiles(['a'])).toEqual({ found: 0 });
    showOpenFilePicker.mockRejectedValueOnce(new Error('AbortError'));
    expect(await pickFiles(['a'])).toBeNull();
  } finally {
    Reflect.deleteProperty(window, 'showOpenFilePicker');
  }
});

it('asks VS Code for several, copies only those it needs, and gives the others back', async () => {
  mockDocs.host = 'vscode';
  link('one', 'same.bin', 'first');
  link('two', 'same.bin', 'second');
  link('a', 'a.bin', 'aaa');
  const file = (path: string) => ({
    ...{ token: `t:${path}`, path, name: path.split('/').pop(), mtime: '' },
    size: mockDisk.get(path)?.length,
  });
  const asked = jest.mocked(vs.request).mockImplementation(req =>
    Promise.resolve(
      req.op === 'pick'
        ? {
            files: ['C:/new/a.bin', 'C:/two/same.bin', 'C:/new/else.bin'].map(file),
          }
        : {}
    )
  );
  expect(await pickFiles(['one', 'two', 'a'])).toEqual({ found: 2 });
  expect(asked.mock.calls[0][0]).toEqual({
    ...{ op: 'pick', title: 'Pick the linked files', many: true },
  });
  expect(now()).toEqual({ one: 'missing', two: 'C:/two/same.bin', a: 'C:/new/a.bin' });
  expect([...mockCopied].sort()).toEqual(['C:/new/a.bin', 'C:/two/same.bin']);
  const closed = asked.mock.calls.flatMap(([r]) => (r.op === 'close' ? [r.token] : []));
  expect(closed).toEqual(['t:C:/new/else.bin']);
});

describe('the same contents with another time', () => {
  const NOW = '2026-05-04T03:02:01.000Z';
  const LARGE = 'x'.repeat(QUICK_WHOLE_BYTES + 1);
  /** The host's words of the file: its size and its time; `a.bin` is what it opens */
  const answers = (size: number) => {
    const file = {
      state: 'ready',
      file: 'a.bin',
      token: 't:a.bin',
      size,
      mtime: NOW,
      real: 'C:/new/a.bin',
    };
    const reply = (r: { op: string }) =>
      Promise.resolve(r.op === 'stat' ? { exists: true, size, mtime: NOW } : file);
    mockDocFile.mockImplementation(reply);
    jest.mocked(vs.request).mockImplementation(reply);
    const handle = {
      getFile: () => Promise.resolve(new File(['x'.repeat(size)], 'a.bin', { lastModified: 0 })),
    };
    mockHandles.set('a', handle);
  };
  const ready = (was: string, mtime = '2020-01-01T00:00:00.000Z') => {
    link('a', 'a.bin', was);
    const s = useSourceStore.getState().sources.a;
    Object.assign((s.ref as { fingerprint: object }).fingerprint, { mtime });
    useSourceStore
      .getState()
      .patch('a', { state: 'ready', value: { file: 'was' }, resolvedPath: 'C:/new/a.bin' });
    return s.ref;
  };
  const time = () =>
    (useSourceStore.getState().sources.a.ref as { fingerprint: { mtime: string | null } })
      .fingerprint.mtime;

  it.each(['desktop', 'vscode', 'web'])('is the link’s at the focus: %s', async host => {
    mockDocs.host = host;
    mockDisk.set('a.bin', 'aaa');
    answers(3);
    const before = ready('aaa');
    await focusCheck();
    expect(now()).toEqual({ a: expect.stringMatching(/^a\.bin/) as string });
    const expected = host === 'web' ? new Date(0).toISOString() : NOW;
    expect(time()).toBe(expected);
    // An undo step that holds the reference leads to the one of now: no change of the document's
    expect(rewrittenRef(before)).toBe(useSourceStore.getState().sources.a.ref);
    const { ref } = useSourceStore.getState().sources.a;
    await focusCheck();
    expect(useSourceStore.getState().sources.a.ref).toBe(ref);
    // Another byte in it: changed
    mockDisk.set('a.bin', 'aab');
    ready('aaa');
    await focusCheck();
    expect(now()).toEqual({ a: 'changed' });
  });

  it.each(['desktop', 'vscode', 'web'])('is remembered when the document opens: %s', async host => {
    mockDocs.host = host;
    mockDisk.set('a.bin', LARGE);
    answers(LARGE.length);
    ready(LARGE);
    useSourceStore.getState().patch('a', { state: 'resolving', value: null });
    await resolveOne('a');
    expect(now()).toEqual({ a: expect.stringMatching(/^a\.bin/) as string });
    // So the focus finds nothing to say
    await focusCheck();
    expect(now()).toEqual({ a: expect.stringMatching(/^a\.bin/) as string });
  });

  it('doesn’t tell of a file the quick hash doesn’t read whole', async () => {
    mockDisk.set('a.bin', LARGE);
    answers(LARGE.length);
    ready(LARGE);
    await focusCheck();
    expect(now()).toEqual({ a: 'changed' });
  });
});

it('VS Code: a link that an undo brings back has its value, though its copy went', async () => {
  mockDocs.host = 'vscode';
  const file = (path: string) => ({ token: `t:${path}`, path, name: 'a.bin', mtime: '', size: 3 });
  const other = 'C:/new/c.bin';
  mockDisk.set(other, 'ccc');
  let picked = 'C:/new/a.bin';
  jest
    .mocked(vs.request)
    .mockImplementation(req =>
      Promise.resolve(
        req.op === 'pick'
          ? file(picked)
          : req.op === 'resolve'
            ? { state: 'ready', token: 't:C:/new/a.bin', size: 3 }
            : {}
      )
    );
  link('a', 'a.bin', 'aaa');
  await locate('a');
  const before = useSourceStore.getState().sources.a;
  picked = other;
  await locate('a');
  expect(now()).toEqual({ a: `${other} different` });
  // The undo's restore, and what follows it
  useSourceStore.getState().put('a', before);
  await resolveAll();
  const { state, value } = useSourceStore.getState().sources.a;
  expect(state).toBe('ready');
  expect(mockOpen).toContain((value as { file: string }).file);
});
