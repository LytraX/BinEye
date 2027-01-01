/** What is added to the sheet between VS Code's request for a save and its word that it's written */
import '@i18n';
import { waitFor } from '@testing-library/react';
import en from '@shared/i18n/languages/en/tools/bitsmixer';
import { isEmbedded } from '@shared/format/bitsmixer';
import { flushHistory, historySequence } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { setSecret, useSecrets } from '@/bitsmixer/stores/secrets';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { keepInDocument, takeOut } from '@/bitsmixer/features/secrets/in-document';
import { makeSecret } from '@/bitsmixer/features/secrets/make-secret';
import type * as Containers from './container-test-utils';
import { containerOf } from './container-test-utils';
import type * as DocumentModule from './document';
import * as documentModule from './document';
import { Documents } from './document';
import * as host from './vscode-host';

/** The editor's folder: a file's name -> what it holds */
const mockFolder = new Map<string, string>();
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => {
  const { documentsOver } = jest.requireActual<typeof Containers>('./container-test-utils');
  const { client } = documentsOver({
    read: file => mockFolder.get(file) ?? '',
    write: (file, content) => void mockFolder.set(file, content),
  });
  const openFile = ({ name }: { name: string }) => Promise.resolve({ file: name });
  const all = { ...client, openFile, closeFile: () => Promise.resolve() };
  return { runtime: { ensureClient: () => Promise.resolve(all) } };
});
// What *Make this a secret…* works on is each test's own
jest.mock('./document', () => ({
  __esModule: true,
  ...jest.requireActual<typeof DocumentModule>('./document'),
}));
jest.mock('./vscode-host', () => ({
  connect: jest.fn(),
  request: jest.fn(() => Promise.resolve({})),
  onAsk: jest.fn(),
  onEvent: jest.fn(),
  serve: jest.fn(),
  unserve: jest.fn(),
}));
jest.mock('./web-storage', () => ({
  editorHandle: (name: string) => Promise.resolve({ name }),
  removeEditorEntry: (name: string) => Promise.resolve(mockFolder.delete(name)),
  sweepEditors: () => Promise.resolve(),
}));

jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve(true) }));
let mockIsKept = false;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: {
    run: (typed: Record<string, string>, isOn: boolean, signal: AbortSignal) => Promise<unknown>;
  }) => {
    const typed = { name: 'SECRET', password: 'pw-lamp', again: 'pw-lamp' };
    return (await config.run(typed, mockIsKept, new AbortController().signal)) === null;
  },
}));

afterEach(() => jest.clearAllMocks());

it('a Report’s picture added while VS Code writes the file is in the next save', async () => {
  jest.mocked(host.connect).mockResolvedValue({
    name: 'Untitled-1.bitsmixer.bineye',
    path: '/sheets/Untitled-1.bitsmixer.bineye',
    untitled: true,
    trusted: true,
    platform: 'posix',
    file: null,
    backup: null,
  });
  const doc = new Documents();
  doc.start();
  await waitFor(() => expect(host.onAsk).toHaveBeenCalled());
  await doc.flush();
  const [[ask]] = jest.mocked(host.onAsk).mock.calls;
  const report = useSheetStore.getState().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });

  /** What VS Code pulled, with something done before it says that the file is written */
  async function save(during?: () => void): Promise<string> {
    const { src } = await ask({ op: 'save', saveAs: false });
    const name = String(src);
    const file = mockFolder.get(name) ?? '';
    during?.();
    await ask({ op: 'saved', src: name, saveAs: false, ok: true, size: 1 });
    await doc.flush();
    return file;
  }

  await save(() => {
    const picture = doc.embedBytes('src-1', 'a.png', Buffer.from('picture'));
    useSourceStore.getState().put('src-1', picture);
    const images = [{ url: 'a.png', source: 'src-1', size: 7 }];
    useSheetStore.getState().editReport(report, { images });
    flushHistory();
  });
  expect(useSourceStore.getState().sources['src-1'].state).toBe('ready');
  expect(useDocStore.getState().message).toBeNull();
  const { ref } = useSourceStore.getState().sources['src-1'];
  const { entries } = containerOf(await save());
  expect(entries.get(isEmbedded(ref) ? ref.entry : '')).toBe('picture');
  doc.retire();
});

it('the secrets that the document keeps are in the saved file and in the backup, as a block', async () => {
  jest.mocked(host.connect).mockResolvedValue({
    name: 'Untitled-2.bitsmixer.bineye',
    path: '/sheets/Untitled-2.bitsmixer.bineye',
    untitled: true,
    trusted: true,
    platform: 'posix',
    file: null,
    backup: null,
  });
  const doc = new Documents();
  doc.start();
  await waitFor(() => expect(host.onAsk).toHaveBeenCalled());
  await doc.flush();
  const [[ask]] = jest.mocked(host.onAsk).mock.calls;
  const namesIn = (file: unknown) => {
    const { manifest } = containerOf(mockFolder.get(String(file)) ?? '');
    return (JSON.parse(manifest) as { secrets?: { names: string[] } }).secrets?.names;
  };
  const backedUp = async () => namesIn((await ask({ op: 'backup', have: null })).src);
  /** The names in what VS Code pulled for its file */
  async function save(): Promise<string[] | undefined> {
    const { src } = await ask({ op: 'save', saveAs: false });
    const names = namesIn(src);
    await ask({ op: 'saved', src: String(src), saveAs: false, ok: true, size: 1 });
    await doc.flush();
    return names;
  }
  const marked = () =>
    jest.mocked(host.request).mock.calls.filter(([{ op }]) => op === 'unsaved').length;

  for (const name of ['API_KEY', 'TOKEN']) {
    useSheetStore.getState().addNode({ kind: 'secret', name }, { x: 0, y: 0 });
    flushHistory();
    setSecret(name, `value-${name}`);
  }
  const before = marked();
  await keepInDocument('API_KEY');
  await keepInDocument('TOKEN');
  // No step tells VS Code that the document isn't as its file any more
  expect(marked()).toBe(before + 2);
  expect(await backedUp()).toEqual(['API_KEY', 'TOKEN']);
  expect(await save()).toEqual(['API_KEY', 'TOKEN']);
  await takeOut('API_KEY');
  expect(marked()).toBe(before + 3);
  expect(await backedUp()).toEqual(['TOKEN']);
  expect(await save()).toEqual(['TOKEN']);
  expect(useSecrets.getState().notes).toEqual({ API_KEY: 'typed', TOKEN: 'document' });
  expect([...mockFolder.values()].join('\n')).not.toMatch(/value-|pw-/);
  doc.retire();
});

it.each([
  ['typed alone', false],
  ['kept in the document', true],
])('an Input that became a secret is in no backup from then on: %s', async (_, isKept) => {
  mockIsKept = isKept;
  mockFolder.clear();
  jest.mocked(host.connect).mockResolvedValue({
    name: 'Untitled-3.bitsmixer.bineye',
    path: '/sheets/Untitled-3.bitsmixer.bineye',
    untitled: true,
    // Restricted Mode offers the document alone
    trusted: !isKept,
    platform: 'posix',
    file: null,
    backup: null,
  });
  const doc = new Documents();
  Object.assign(documentModule, { documents: doc });
  doc.start();
  await waitFor(() => expect(host.onAsk).toHaveBeenCalled());
  await doc.flush();
  const [[ask]] = jest.mocked(host.onAsk).mock.calls;
  const value = 'zq#7Vk-blue-kettle'.repeat(400);
  const hex = Buffer.from(value).toString('hex');
  const withValue = () =>
    [...mockFolder].flatMap(([name, content]) =>
      content.includes(value) || content.includes(hex) ? [name] : []
    );
  const save = async () => {
    const { src } = await ask({ op: 'save', saveAs: false });
    await ask({ op: 'saved', src: String(src), saveAs: false, ok: true, size: 1 });
    await doc.flush();
  };
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  const input = () => {
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    if (node?.kind !== 'input') throw new Error('no Input');
    return node;
  };
  setTyped(input().source, hex, 'text');
  flushHistory();
  await save();
  setTyped(input().source, `${hex}21`, 'text');
  flushHistory();
  const before = await ask({ op: 'backup', have: null });
  // The control: it's in the document's file and in the backup's
  expect(withValue()).toHaveLength(2);

  const step = historySequence();
  await makeSecret(input());
  await doc.flush();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const { outcome } = await ask({ op: 'history', direction: 'undo', step });
  expect(outcome).toBe('missing');
  const { beforeSecret: text } = en.history;
  expect(useDocStore.getState().message).toEqual({ kind: 'info', text });
  expect(jest.mocked(host.request)).toHaveBeenCalledWith({ op: 'unsaved' });
  const have = { gen: String(before.gen), size: Number(before.size) };
  const after = await ask({ op: 'backup', have });
  // A file of its own, which the extension puts in the place of the one before
  expect(after.from).toBe(0);
  expect(after.gen).not.toBe(before.gen);
  expect(withValue()).toHaveLength(1);
  expect(mockFolder.has(String(before.src))).toBe(false);
  expect(useSecrets.getState().notes).toEqual({ SECRET: isKept ? 'document' : 'typed' });
  await save();
  expect(withValue()).toEqual([]);
  expect(useDocStore.getState().message).toBeNull();
  doc.retire();
});
