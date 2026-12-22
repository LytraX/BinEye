/**
 * Pick files… and Locate…: which picked file is which link's, and what each host is asked. The
 * files are paths of a stand-in disk; the engine's part (open, the quick hash) is stood in for
 */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { focusCheck, locate, pickFiles, resolveOne } from './links';
import * as vs from './vscode-host';

const mockDocs = { host: 'desktop', docId: 'test-doc' };
jest.mock('./document', () => ({ documents: mockDocs }));
jest.mock('./vscode-host', () => ({ ...jest.requireActual('./vscode-host'), request: jest.fn() }));
const mockHandles = new Map<string, unknown>();
jest.mock('./web-storage', () => ({
  hasFilePickers: () => true,
  putHandle: (_doc: string, id: string, handle: unknown) =>
    Promise.resolve(void mockHandles.set(id, handle)),
  getHandle: () => Promise.resolve(null),
  removeEditorEntry: jest.fn(() => Promise.resolve()),
}));
const mockCopied: string[] = [];
jest.mock('./vscode-pick', () => ({
  ...jest.requireActual('./vscode-pick'),
  copyPicked: (o: { path: string; name: string; token: string }) => {
    mockCopied.push(o.path);
    return Promise.resolve({ ...o, source: o.path, copy: `copy-${o.name}`, vscodeFile: o.token });
  },
}));

/** What each path holds */
const mockDisk = new Map<string, string>();
const mockOpened: string[] = [];
const mockClosed: string[] = [];
jest.mock('@/bitsmixer/engine/runtime', () => {
  const client = {
    openFile: (from: string | { name: string }) => {
      const file = typeof from === 'string' ? from : from.name;
      const held = mockDisk.get(file);
      if (held === undefined) return Promise.reject(new Error('gone'));
      mockOpened.push(file);
      return Promise.resolve({ file, size: held.length });
    },
    fileQuick: (file: string) => Promise.resolve({ quick: `q:${mockDisk.get(file)}` }),
    fileStamp: () => Promise.resolve('1'),
    closeFile: (file: string) => Promise.resolve(void mockClosed.push(file)),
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

const picks = (...paths: string[]) =>
  showOpenDialog.mockResolvedValue({ success: true, path: paths[0], paths });

beforeEach(() => {
  Object.assign(globalThis, { TextDecoder, TextEncoder, showOpenDialog });
  mockDocs.host = 'desktop';
  platform.mockReturnValue('Win32');
  useSourceStore.getState().reset();
  mockDisk.clear();
  mockHandles.clear();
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
  // The one no link asks for isn't read, nor approved for the document
  expect(mockOpened).not.toContain('C:/new/else.bin');
  const approved = mockDocFile.mock.calls.flatMap(([r]: [{ op: string; path: string }]) =>
    r.op === 'linkCreated' ? [r.path] : []
  );
  expect(approved).toEqual(['C:/new/a.bin', 'C:/new/B.BIN', 'C:/new/c.bin']);
});

it('minds the case of a name where the system does', async () => {
  platform.mockReturnValue('Linux x86_64');
  link('b', 'b.bin', 'bbb');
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

  it('leave a file that could be either’s', async () => {
    link('two', 'same.bin', 'first');
    picks('C:/one/same.bin');
    expect(await pickFiles(['one', 'two'])).toEqual({ found: 0 });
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

it('takes one file of any name for Locate…', async () => {
  link('a', 'a.bin', 'aaa');
  showOpenDialog.mockResolvedValue({ success: true, path: 'C:/new/else.bin' });
  await locate('a');
  expect(showOpenDialog).toHaveBeenCalledWith('All Files', '*.*', undefined, false);
  expect(now()).toEqual({ a: 'C:/new/else.bin different' });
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
  link('b', 'b.bin', 'bbb');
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
  link('a', 'a.bin', 'aaa');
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
