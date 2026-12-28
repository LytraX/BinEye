/**
 * What the sheet says and does with values that something damaged in the document's file: the node's
 * warning, Collapse, copies, and the files they are saved in.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@i18n';
import { createManifest, isEmbedded, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { collapseNodes } from '@/bitsmixer/features/surface/make-chain';
import { NodeStatus } from '@/bitsmixer/features/nodes/status/node-status';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { collapseRefused } from '@/bitsmixer/stores/chain-actions';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  checking,
  containerOf,
  contentWith,
  disk,
  picked,
  resetDesktopHost,
} from './desktop-host-test-utils';
import * as documentModule from './document';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => ({
    getNodeRect: () => null,
    getContainerRect: () => null,
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  }),
}));
const mockSaid = jest.fn<undefined, [string]>();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSaid(text),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const VALUE = 'This value is damaged in the file';
const REFUSED = 'The data of Key can’t be read, so it can’t go in a chain';
const sheet = useSheetStore.getState;
let doc: documentModule.Documents;

const source = (id: string) => ({
  ...{ id, kind: 'data' as const, kindVersion: 1 as const, mode: 'embedded' as const },
  ...{ form: 'hex' as const, size: 5000, entry: `sources/${id}/1.bin`, masking: null },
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
        ...{ mode: 'edit', images: [{ url: 'p.png', source: 'c', size: 5000 }] },
      },
    ],
    edges: [{ id: 'e', from: { node: 'key', port: 'out' }, to: { node: 'op', port: 'in' } }],
  });
  manifest.sources = ['a', 'b', 'c'].map(source);
  const entries = new Map(manifest.sources.map(({ id }) => [source(id).entry, 'x'.repeat(5000)]));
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
    await waitFor(() => expect(useDocStore.getState().message?.text).toMatch(/^The data of/));
    expect(sheet().nodes).toHaveLength(4);
  });

  it('makes one of the sound values beside it', async () => {
    await open(A);
    act(() => collapseNodes(['sound']));
    // It opens
    await waitFor(() => expect(sheet().nodes.map(({ id }) => id)).not.toContain('report'));
    expect(useDocStore.getState().message).toBeNull();
  });
});

it('a copy of it is made, and says so', async () => {
  await open(A);
  sheetCopies.copy(['sound', 'op']);
  await isKnown();
  expect(mockSaid).not.toHaveBeenCalled();
  sheetCopies.copy(['key', 'op']);
  await waitFor(() =>
    expect(mockSaid).toHaveBeenCalledWith('Copied. A value in it is damaged in the file')
  );
  sheetCopies.duplicate(['key']);
  await waitFor(() => expect(sheet().nodes).toHaveLength(5));
  const { id } = sheet().nodes[4];
  expect(warningOf(id)).toBe(VALUE);
  expect(Object.values(useSourceStore.getState().sources).every(s => isEmbedded(s.ref))).toBe(true);
});
