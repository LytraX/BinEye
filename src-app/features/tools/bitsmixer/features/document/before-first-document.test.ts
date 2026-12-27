/** What is dropped and pasted on the empty sheet that shows before the start's document is in place */
import '@i18n';
import '@utils/blob-test-utils';
import { createManifest, isEmbedded, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { shippedDocuments } from '@shared/tools/bitsmixer/edit/copied-documents-test-utils';
import { markLoad, resetLoadMarks } from '@utils/load-marks';
import { hostStorage } from '@utils/store/host-storage';
import { addFiles } from '@/bitsmixer/features/sheets/bitsmixer-sheet/add-files';
import { copiedClipboard } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-clipboard-test-utils';
import { pasteContent } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-content';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { contentWith } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, disk, nameOf, readValue, resetDesktopHost } from './desktop-host-test-utils';
import { documents } from './document';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));
const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({
  ...jest.requireActual<object>('@shared/ui/snack'),
  showSnack: (text: string) => mockSnack(text),
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const DROPPED = 'C:\\Cases\\a.bin';

/** The user's file, its sheet moved and made smaller */
function onDisk(id: string): void {
  const manifest = createManifest(id);
  Object.assign(manifest.sheets[0], { pan: { x: 100, y: 50 }, zoom: 0.5 });
  disk.files.set(FILE, contentWith(serializeManifest(manifest), new Map()));
  disk.files.set(DROPPED, 'x');
  approve(FILE);
}

const text = (said: string) =>
  ({
    types: ['text/plain'],
    files: [],
    items: [],
    getData: (type: string) => (type === 'text/plain' ? said : ''),
  }) as unknown as DataTransfer;

/** An Input, a chain and a view, wired, and a File with its bytes, as another window copied them */
function copiedNodes() {
  const shipped = new Map(shippedDocuments());
  const document = shipped.get('chains.bitsmixer.bineye');
  const files = shipped.get('inputs-and-files.bitsmixer.bineye');
  const file = files?.sheets[0].nodes.find(n => n.type === 'source');
  const value = files?.sources.find(isEmbedded);
  if (!document || !file || !value) throw new Error('the pictures have other documents');
  const [{ nodes, edges }] = document.sheets;
  nodes.push({ ...file, id: 'n99', x: nodes[0].x, y: nodes[0].y + 600, source: 'src-99' });
  document.sources.push({ ...value, id: 'src-99', size: 4 });
  const entries = new Map([[value.entry, new TextEncoder().encode('kept')]]);
  return { data: copiedClipboard(document, entries), nodes, edges, chains: document.chains ?? [] };
}

function dropAndPaste(): void {
  const file = { path: DROPPED, name: 'a.bin', size: 1, temporary: false };
  void addFiles([{ file, at: { x: 300, y: 200 } }]);
  void pasteContent(text('typed'), { point: { x: 340, y: 412 }, isMiddle: false });
}

async function settled() {
  await documents.flush();
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0));
  flushHistory();
  const nodes = useSheetStore.getState().nodes.map(({ kind, x, y }) => ({ kind, x, y }));
  return { nodes: nodes.sort((a, b) => a.y - b.y), dirty: useDocStore.getState().dirty };
}
// The same places in the window, on a sheet that is moved and smaller
const ARRIVED = {
  nodes: [
    { kind: 'file', x: 400, y: 300 },
    { kind: 'input', x: 400, y: 700 },
  ],
  dirty: true,
};

function lastSession(): void {
  resetDesktopHost();
  const docId = `doc-${'a'.repeat(32)}`;
  onDisk(docId);
  disk.notes.set(nameOf(docId, FILE), { doc: docId, name: 'A', path: FILE });
  const session = { docId, name: 'A', path: FILE, dirty: false, work: false };
  hostStorage.setItem(BM_SESSION_KEY, JSON.stringify(session));
}

it('waits for the document of the last session, and goes to it', async () => {
  lastSession();
  documents.start();
  dropAndPaste();
  expect(await settled()).toEqual(ARRIVED);
  expect(useDocStore.getState().path).toBe(FILE);
  expect(mockSnack).not.toHaveBeenCalled();
});

it('goes to one that is opened in that moment', async () => {
  await documents.newDocument();
  resetLoadMarks();
  void documents.openPath(FILE);
  dropAndPaste();
  expect(await settled()).toEqual(ARRIVED);
  expect(mockSnack).not.toHaveBeenCalled();
});

it('copied nodes go to it once, with their wires, chains and data', async () => {
  await documents.newDocument();
  resetLoadMarks();
  void documents.openPath(FILE);
  const { data, nodes, edges, chains } = copiedNodes();
  void pasteContent(data, { point: { x: 340, y: 412 }, isMiddle: false });
  const arrived = await settled();
  const sheet = useSheetStore.getState();
  expect(useDocStore.getState().path).toBe(FILE);
  expect(sheet.nodes.map(n => n.kind)).toEqual(['input', 'chain', expect.any(String), 'file']);
  // Held together, where the pointer was in the window
  const [first] = sheet.nodes;
  expect(sheet.nodes.map(({ x, y }) => [x - first.x, y - first.y])).toEqual(
    nodes.map(({ x, y }) => [x - nodes[0].x, y - nodes[0].y])
  );
  expect(first).toMatchObject({ x: 400, y: 700 });
  expect(sheet.edges).toHaveLength(edges.length);
  expect(useChainsStore.getState().versions.map(({ id }) => id)).toEqual(
    chains.map(chain => (chain as { id: string }).id)
  );
  const file = sheet.nodes.find(n => n.kind === 'file');
  expect(readValue(file?.source ?? '')).toBe('kept');
  expect(Object.keys(useSourceStore.getState().sources)).toHaveLength(2);
  expect(arrived.dirty).toBe(true);
  expect(mockSnack).not.toHaveBeenCalled();
});

it('waits for nothing once a document is there', async () => {
  markLoad('doc-restored');
  expect(documents.untilPlaced()).toBeNull();
  await documents.newDocument();
  void pasteContent(text('typed'), { point: { x: 0, y: 0 }, isMiddle: false });
  expect(useSheetStore.getState().nodes).toHaveLength(1);
});
