/** Saves of a document in which the sources of copied nodes share an entry: it's written once */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import { createManifest, isEmbedded, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  containerOf,
  contentWith,
  disk,
  readValue,
  resetDesktopHost,
} from './desktop-host-test-utils';
import { Documents } from './document';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const TEXT = 'what both hold';
let doc: Documents;

beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  const chosen: DialogResult = { success: true, path: OTHER };
  Object.assign(window, { showSaveDialog: () => Promise.resolve(chosen) });
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE, OTHER);
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
});
afterEach(() => {
  doc.retire();
  Reflect.deleteProperty(window, 'showSaveDialog');
});

/** Three Inputs with one entry between them */
function addThree(): string[] {
  const ids = [0, 1, 2].map(at => {
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: at * 200 });
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    return node && 'source' in node ? (node.source ?? '') : '';
  });
  const first = doc.embedBytes(ids[0], 'a.bin', new Uint8Array(Buffer.from(TEXT)));
  for (const id of ids) useSourceStore.getState().put(id, { ...first, ref: { ...first.ref, id } });
  flushHistory();
  return ids;
}

it.each([
  ['Save', 'kept in the working copy', FILE],
  ['Save', 'waiting', FILE],
  ['Save as', 'kept in the working copy', OTHER],
  ['Save as', 'waiting', OTHER],
])('%s, with the value %s', async (how, where, path) => {
  const ids = addThree();
  if (where !== 'waiting') await doc.flush();
  await (how === 'Save' ? doc.save() : doc.saveAs());
  expect(useDocStore.getState()).toMatchObject({ path, dirty: false });
  const { manifest, entries } = containerOf(disk.files.get(path) ?? '');
  const { sources } = JSON.parse(manifest) as ReturnType<typeof createManifest>;
  const names = sources.filter(isEmbedded).map(({ entry }) => entry);
  expect(names).toHaveLength(3);
  expect([...entries]).toEqual([[names[0], TEXT]]);
  expect(ids.map(readValue)).toEqual([TEXT, TEXT, TEXT]);
});
