/** What is dropped and pasted on the empty sheet that shows before the start's document is in place */
import '@i18n';
import '@utils/blob-test-utils';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { markLoad, resetLoadMarks } from '@utils/load-marks';
import { hostStorage } from '@utils/store/host-storage';
import { addFiles } from '@/bitsmixer/features/sheets/bitsmixer-sheet/add-files';
import { pasteContent } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-content';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { contentWith } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, disk, nameOf, resetDesktopHost } from './desktop-host-test-utils';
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

it('waits for the document of the last session, and goes to it', async () => {
  resetDesktopHost();
  const docId = `doc-${'a'.repeat(32)}`;
  onDisk(docId);
  disk.notes.set(nameOf(docId, FILE), { doc: docId, name: 'A', path: FILE });
  const session = { docId, name: 'A', path: FILE, dirty: false, work: false };
  hostStorage.setItem(BM_SESSION_KEY, JSON.stringify(session));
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

it('waits for nothing once a document is there', async () => {
  markLoad('doc-restored');
  expect(documents.untilPlaced()).toBeNull();
  await documents.newDocument();
  void pasteContent(text('typed'), { point: { x: 0, y: 0 }, isMiddle: false });
  expect(useSheetStore.getState().nodes).toHaveLength(1);
});
