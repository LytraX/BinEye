/**
 * What the sheet says and does with values that something damaged in the document's file: the node's
 * warning, Collapse, copies, and the files they are saved in.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@i18n';
import {
  createManifest,
  isEmbedded,
  parseManifest,
  serializeManifest,
} from '@shared/format/bitsmixer';
import { entryBytes } from '@shared/headless/bitsmixer/embedded';
import { saveChainWithValues } from '@shared/mcp/chain-save';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { editDocument } from '@shared/tools/bitsmixer/edit/document-edits';
import { refWithPatch, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { crc32 } from '@shared/utils/crc32';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { noteCopiedNodes } from '@ui/clipboard-kind';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { collapseNodes } from '@/bitsmixer/features/surface/make-chain';
import { NodeStatus } from '@/bitsmixer/features/nodes/status/node-status';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { pasteNodes } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import { lastCopy } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import { collapseRefused } from '@/bitsmixer/stores/chain-actions';
import { isDamaged, useDamagedValues } from '@/bitsmixer/stores/damaged-values';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { goTo, isOpen, openInstance } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  checking,
  client as engine,
  containerOf,
  contentWith,
  disk,
  hexOfText,
  picked,
  readValue,
  resetDesktopHost,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { BUSY_PAUSE_MS } from './entry-checks';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));
// The agents' engine reads the same containers
jest.mock('@shared/headless/bitsmixer/client', () => ({
  headlessClient: () => jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').client,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => ({
    getNodeRect: () => null,
    getContainerRect: () => null,
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  }),
}));
const mockSaid = jest.fn<undefined, [string]>();
// The test's containers are slow with a real one of 1 MiB
jest.mock('@/bitsmixer/features/input-editor/use-input-bytes', () => ({
  ...jest.requireActual<object>('@/bitsmixer/features/input-editor/use-input-bytes'),
  MEMORY_EDIT_MAX: 100_000,
}));
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSaid(text),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const VALUE = 'This value is damaged in the file';
const COPIED = 'Copied. A value in it is damaged in the file';
const REFUSED = 'Key is damaged in the file, so it can’t go in a chain';
const sheet = useSheetStore.getState;
let doc: documentModule.Documents;

/** Of each value */
let size = 0;
beforeEach(() => void (size = 5000));
const source = (id: string) => ({
  ...{ id, kind: 'data' as const, kindVersion: 1 as const, mode: 'embedded' as const },
  ...{ form: 'hex' as const, size, entry: `sources/${id}/1.bin`, masking: null },
});

/** Two Inputs with an op behind the first, and a Report with a picture, as a file has them */
function written(damaged: readonly string[]): string {
  const manifest = createManifest();
  const at = { x: 0, y: 0 };
  Object.assign(manifest.sheets[0], {
    nodes: [
      { ...at, id: 'key', type: 'input', source: 'a', name: 'Key' },
      { ...at, id: 'sound', type: 'input', source: 'b', name: 'Sound' },
      { ...at, id: 'op', type: 'op', op: 'bytes.order.reverse', opVersion: 1, params: {} },
      {
        ...{ ...at, id: 'report', type: 'monitor', monitorType: 'report', kindVersion: 1 },
        ...{ width: 400, height: 300, text: '![p](p.png)', syntax: 'brace', slots: [] },
        ...{ mode: 'edit', images: [{ url: 'p.png', source: 'c', size }] },
      },
    ],
    edges: [{ id: 'e', from: { node: 'key', port: 'out' }, to: { node: 'op', port: 'in' } }],
  });
  manifest.sources = ['a', 'b', 'c'].map(source);
  const entries = new Map(manifest.sources.map(({ id }) => [source(id).entry, 'x'.repeat(size)]));
  return contentWith(serializeManifest(manifest), entries, new Set(damaged));
}
const [A, , C] = ['a', 'b', 'c'].map(id => source(id).entry);

async function open(...damaged: string[]): Promise<void> {
  resetDesktopHost();
  checking.wait = null;
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, written(damaged));
  approve(FILE);
  mockSaid.mockClear();
  doc = new documentModule.Documents();
  jest.replaceProperty(documentModule, 'documents', doc);
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
}
afterEach(() => {
  cleanup();
  doc.retire();
  // Those of a test that failed, too: the next ones would fail for them
  jest.restoreAllMocks();
  Reflect.deleteProperty(window, 'showSaveDialog');
});

const isKnown = () =>
  doc.checks.known(Object.values(useSourceStore.getState().sources).map(({ ref }) => ref));
/** What the node's status says when it's opened, or null where the node has none */
const warningOf = (nodeId: string) => {
  const { unmount } = render(<NodeStatus nodeId={nodeId} title={nodeId} />);
  const icon = screen.queryByLabelText('Status');
  if (icon) fireEvent.click(icon);
  const said = icon && screen.getByRole('dialog').textContent;
  unmount();
  return said;
};

const settled = async () => {
  for (let i = 0; i < 8; i++) await new Promise(done => setTimeout(done, 0));
};
/** An edit that is kept over the entry until a save */
function edit(id: string): void {
  const source = useSourceStore.getState().sources[id];
  const patch = [{ at: 0, delete: 1, hex: '41' }];
  useSourceStore.getState().put(id, {
    ...source,
    ref: refWithPatch(source.ref, patch, size),
    ...(source.value && { value: valueWithPatch(source.value, patch) }),
  });
  flushHistory();
}
/** Another value typed in the place of one: what was there */
async function typedOver(id: string): Promise<{ hex: string }> {
  const hex = hexOfText(readValue(id) ?? '');
  setTyped(id, `${hex}42`, 'hex');
  flushHistory();
  await settled();
  return { hex };
}
/** What an agent's `save_chain` of the open document refuses; null for a chain made */
async function byAgent(ids: string[], damaged: string[]): Promise<string | null> {
  const read = parseManifest(doc.copyNow().content);
  if (!read.success) throw new Error(JSON.stringify(read.error));
  const homes = doc.describe().homes as Record<string, string>;
  const saved = await saveChainWithValues(
    editDocument(read.manifest, true),
    read.manifest.sheets[0].id,
    ids,
    'Chain 1',
    ref => {
      const crc = crc32(Buffer.from('x'.repeat(size)));
      const stored = { name: ref.entry, size, crc: damaged.includes(ref.entry) ? 1 : crc };
      return entryBytes(ref, homes[ref.entry], stored);
    }
  );
  return 'refused' in saved ? (saved.refused ?? null) : null;
}

it('is said on the node that holds it, by itself, and not on those behind it', async () => {
  await open(A, C);
  render(<NodeStatus nodeId="key" title="Key" />);
  expect(screen.queryByLabelText('Status')).toBeNull();
  await waitFor(() => expect(screen.getByLabelText('Status')).toBeVisible());
  await isKnown();
  cleanup();
  expect(['key', 'sound', 'op'].map(warningOf)).toEqual([VALUE, null, null]);
  expect(warningOf('report')).toBe('A picture here is damaged in the file');
});

it('stays in the file that the document is saved in, and in a copy of it', async () => {
  await open(A);
  await isKnown();
  sheet().moveNodes([{ id: 'key', x: 5, y: 5 }]);
  await doc.save();
  expect([...containerOf(disk.files.get(FILE) ?? '').damaged]).toEqual([A]);
  Object.assign(window, { showSaveDialog: () => picked(OTHER) });
  await doc.saveAs();
  expect([...containerOf(disk.files.get(OTHER) ?? '').damaged]).toEqual([A]);
  expect(warningOf('key')).toBe(VALUE);
  await doc.openPath(OTHER);
  await isKnown();
  expect(warningOf('key')).toBe(VALUE);
});

it('is found while the document is saved into another file, and after one that didn’t open', async () => {
  await open(A);
  const engine = new EventTarget();
  checking.wait = new Promise(done => engine.addEventListener('goes on', () => done()));
  const known = isKnown();
  Object.assign(window, { showSaveDialog: () => picked(OTHER) });
  await doc.saveAs();
  engine.dispatchEvent(new Event('goes on'));
  await known;
  expect(warningOf('key')).toBe(VALUE);

  await open(A);
  disk.files.set(OTHER, written([]));
  approve(OTHER);
  jest.spyOn(useSheetsStore.getState(), 'loadAll').mockImplementationOnce(() => {
    throw new Error('no room');
  });
  await expect(doc.openPath(OTHER)).rejects.toThrow('no room');
  await isKnown();
  expect(warningOf('key')).toBe(VALUE);
});

describe('Collapse', () => {
  const isUnchanged = () => {
    expect(useDocStore.getState().message?.text).toBe(REFUSED);
    expect(sheet().nodes.map(({ id }) => id)).toEqual(['key', 'sound', 'op', 'report']);
    expect(applyHistory('undo')).toBeFalsy();
  };

  it('refuses it by the node’s name, though its check hasn’t begun', async () => {
    await open(A);
    act(() => collapseNodes(['key', 'op']));
    await waitFor(() => expect(useDocStore.getState().message).not.toBeNull());
    isUnchanged();
  });

  it('refuses it at once, and says why at the button, once it’s known', async () => {
    await open(A);
    expect(collapseRefused(['key', 'op']).collapse).toBeNull();
    await isKnown();
    expect(collapseRefused(['key', 'op']).collapse).toBe(REFUSED);
    act(() => collapseNodes(['key', 'op']));
    isUnchanged();
  });

  it('refuses a picture that was read before its check', async () => {
    await open(C);
    act(() => collapseNodes(['report', 'op']));
    await waitFor(() =>
      expect(useDocStore.getState().message?.text).toBe(
        `${nodeTitle(sheet().nodes[3])} is damaged in the file, so it can’t go in a chain`
      )
    );
    expect(sheet().nodes).toHaveLength(4);
  });

  const said = () => useDocStore.getState().message?.text ?? null;

  it.each([false, true])('answers as an agent’s save_chain does, edited: %s', async isEdited => {
    await open(A);
    await isKnown();
    if (isEdited) edit('a');
    const agent = await byAgent(['key', 'op'], [A]);
    act(() => collapseNodes(['key', 'op']));
    await waitFor(() => expect(said() !== null || isOpen()).toBe(true));
    expect([said(), isOpen()]).toEqual(isEdited ? [null, true] : [REFUSED, false]);
    expect(agent).toBe(said());
  });

  it('asks again for a value whose check failed, and goes on without an answer', async () => {
    await open(A);
    const fails = () => jest.spyOn(engine, 'docCheck').mockRejectedValue(new Error('the disk'));
    let check = fails();
    await isKnown();
    expect(warningOf('key')).toBeNull();
    check.mockRestore();
    act(() => collapseNodes(['key', 'op']));
    await waitFor(() => expect(said()).toBe(REFUSED));
    expect(warningOf('key')).toBe(VALUE);

    // The picture is read by then
    await open(C);
    check = fails();
    await isKnown();
    expect(isDamaged(useSourceStore.getState().sources.c)).toBe(false);
    check.mockRestore();
    act(() => collapseNodes(['report', 'op']));
    await waitFor(() => expect(said()).toMatch(/ is damaged in the file, so /));

    await open(A);
    check = fails();
    await isKnown();
    act(() => collapseNodes(['key', 'op']));
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(said()).toBeNull();
    check.mockRestore();
  });

  it('makes one of the sound values beside it', async () => {
    await open(A);
    act(() => collapseNodes(['sound']));
    // It opens
    await waitFor(() => expect(sheet().nodes.map(({ id }) => id)).not.toContain('report'));
    expect(useDocStore.getState().message).toBeNull();
  });
});

it('a check that failed is made again as the engine answers, and not without an end', async () => {
  await open(A);
  const check = jest.spyOn(engine, 'docCheck').mockRejectedValue(new Error('the disk'));
  const calls = () => check.mock.calls.filter(([, entry]) => entry === A).length;
  const answers = () => {
    const store = useEngineStore.getState();
    store.setSynced(store.synced + 1);
  };
  /** Longer than a check waits before it begins */
  const later = () => new Promise(done => setTimeout(done, 2 * BUSY_PAUSE_MS));
  await isKnown();
  expect(calls()).toBe(1);
  await later();
  expect(calls()).toBe(1);
  for (let tries = 2; tries <= 6; tries++) {
    answers();
    await waitFor(() => expect(calls()).toBe(tries));
    await settled();
  }
  answers();
  await later();
  expect(calls()).toBe(6);
  check.mockRestore();

  await open(A);
  const again = jest.spyOn(engine, 'docCheck').mockRejectedValueOnce(new Error('the disk'));
  await isKnown();
  expect(warningOf('key')).toBeNull();
  answers();
  await waitFor(() => expect(isDamaged(useSourceStore.getState().sources.a)).toBe(true));
  again.mockRestore();
});

// More than the engine gives at once, and a List's text past what other fields keep in memory
const SIZES = [5000, 70_000, 110_000];

it.each(SIZES)('typed back by the field’s undo, it is the damaged value again: %i', async bytes => {
  size = bytes;
  await open(A);
  await isKnown();
  const { hex } = await typedOver('a');
  expect(warningOf('key')).toBeNull();
  await doc.flush();
  setTyped('a', hex, 'hex');
  flushHistory();
  const isBack = () => isDamaged(useSourceStore.getState().sources.a);
  await settled();
  expect(isBack()).toBe(true);
  // The steps of the history name it too
  await typedOver('a');
  expect(isBack()).toBe(false);
  act(() => void applyHistory('undo'));
  expect(isBack()).toBe(true);
  await doc.save();
  expect([...containerOf(disk.files.get(FILE) ?? '').damaged]).toEqual([A]);
  expect(useDocStore.getState().dirty).toBe(false);
  // Of the same length, and another
  setTyped('a', hex.replace(/..$/, '00'), 'hex');
  await isKnown();
  expect(warningOf('key')).toBeNull();
});

it('a large value that is edited is not read again for a save', async () => {
  size = 110_000;
  await open(A);
  await isKnown();
  const read = jest.spyOn(engine, 'readInputBytes');
  edit('a');
  await doc.save();
  expect(isDamaged(useSourceStore.getState().sources.a)).toBe(false);
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();
});

it.each([5000, 70_000])('typed back before its check has ended, it is found: %i', async bytes => {
  size = bytes;
  await open(A);
  const engineAnswers = new EventTarget();
  checking.wait = new Promise(done => engineAnswers.addEventListener('on', () => done()));
  const { hex } = await typedOver('a');
  setTyped('a', hex, 'hex');
  await doc.flush();
  expect(warningOf('key')).toBeNull();
  engineAnswers.dispatchEvent(new Event('on'));
  await waitFor(() => expect(useDamagedValues.getState().entries.has(A)).toBe(true));
  await settled();
  expect(isDamaged(useSourceStore.getState().sources.a)).toBe(true);
});

describe('a paste into an open chain', () => {
  // jsdom has none
  beforeAll(() => void Object.assign(document, { execCommand: () => false }));

  let text = '';
  const copy = (ids: string[]) => void (text = sheetCopies.copy(ids));
  const paste = () => pasteNodes(text, () => ({ x: 50, y: 50 }));
  async function inChain(): Promise<string[]> {
    act(() => collapseNodes(['sound']));
    await waitFor(() => expect(isOpen()).toBe(true));
    return sheet().nodes.map(({ id }) => id);
  }
  const isRefused = (before: string[]) => {
    expect(sheet().nodes.map(({ id }) => id)).toEqual(before);
    expect(useDocStore.getState().message?.text).toBe(REFUSED);
  };

  it('refuses it as Collapse does, with everything copied beside it', async () => {
    await open(A);
    copy(['key', 'op']);
    const before = await inChain();
    const { sources } = useSourceStore.getState();
    await act(paste);
    isRefused(before);
    expect(Object.keys(useSourceStore.getState().sources)).toEqual(Object.keys(sources));
  });

  it('refuses it after the document it was copied from was closed', async () => {
    await open(A);
    copy(['key']);
    noteCopiedNodes(1);
    // The bytes come in a second text
    await waitFor(() => expect(lastCopy()?.texts).toHaveLength(2));
    text = lastCopy()?.texts[1] ?? '';
    await waitFor(() => expect(lastCopy()?.damaged?.size).toBe(1));
    disk.files.set(OTHER, written([]));
    approve(OTHER);
    await doc.openPath(OTHER);
    const before = await inChain();
    await act(paste);
    isRefused(before);
  });

  it('asks again for one whose check failed', async () => {
    await open(A);
    const check = jest.spyOn(engine, 'docCheck').mockRejectedValue(new Error('the disk'));
    copy(['key']);
    await settled();
    expect(lastCopy()?.damaged?.size).toBe(0);
    const before = await inChain();
    check.mockRestore();
    await act(paste);
    isRefused(before);
  });

  it('takes a sound one, and an edited one, and a sheet takes any', async () => {
    await open(A);
    copy(['sound']);
    const { length } = await inChain();
    await act(paste);
    expect(sheet().nodes).toHaveLength(length + 1);
    act(() => goTo(0));
    copy(['key']);
    const nodes = sheet().nodes.length;
    await act(paste);
    expect(sheet().nodes).toHaveLength(nodes + 1);
    expect(warningOf(sheet().nodes[nodes].id)).toBe(VALUE);
    edit('a');
    copy(['key']);
    const chain = sheet().nodes.find(({ kind }) => kind === 'chain');
    act(() => void openInstance(chain?.id ?? ''));
    await act(paste);
    expect(sheet().nodes).toHaveLength(length + 2);
    expect(useDocStore.getState().message).toBeNull();
  });
});

it('a copy of it is made, and says so', async () => {
  await open(A);
  sheetCopies.copy(['sound', 'op']);
  await isKnown();
  expect(mockSaid).not.toHaveBeenCalledWith(COPIED);
  sheetCopies.copy(['key', 'op']);
  await waitFor(() => expect(mockSaid).toHaveBeenCalledWith(COPIED));
  sheetCopies.duplicate(['key']);
  await waitFor(() => expect(sheet().nodes).toHaveLength(5));
  const { id } = sheet().nodes[4];
  expect(warningOf(id)).toBe(VALUE);
  expect(Object.values(useSourceStore.getState().sources).every(s => isEmbedded(s.ref))).toBe(true);
});
