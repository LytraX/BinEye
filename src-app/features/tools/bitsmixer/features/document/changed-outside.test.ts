/** The desktop's Save when another program removed the document's file, or put its own in its place */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { hostStorage } from '@utils/store/host-storage';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  away,
  calls,
  changeOutside,
  containerOf,
  contentWith,
  disk,
  handles,
  ops,
  resetDesktopHost,
} from './desktop-host-test-utils';
import { Documents } from './document';
import { docErrorText } from './document-errors';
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
const THEIRS = 'another program’s';
const showSaveDialog = jest.fn<Promise<DialogResult>, []>();
let doc: Documents;

/** A sheet from its file, with a node added since */
beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  Object.assign(window, { showSaveDialog });
  showSaveDialog.mockReset().mockResolvedValue({ success: true, path: OTHER });
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  await edit();
});
afterEach(() => {
  doc.retire();
  Reflect.deleteProperty(window, 'showSaveDialog');
});

async function edit(): Promise<void> {
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  flushHistory();
  await doc.flush();
  expect(useDocStore.getState().dirty).toBe(true);
}
const nodesIn = (path: string) =>
  (
    JSON.parse(containerOf(disk.files.get(path) ?? '').manifest) as {
      sheets: { nodes: unknown[] }[];
    }
  ).sheets[0].nodes.length;
const written = () => ops.filter(({ op, target }) => op === 'saveCommit' || target === 'save');

/** The question, once it's asked */
async function question() {
  for (let turn = 0; turn < 50 && !useDialogStore.getState().open; turn++)
    await new Promise(resolve => setTimeout(resolve, 0));
  const { title, content, confirmText, actions, cancelText } = useDialogStore.getState();
  expect({ title, content, buttons: [confirmText, ...(actions ?? []).map(a => a.text)] }).toEqual({
    title: 'File changed',
    content: 'A.bitsmixer.bineye was changed by another program.',
    buttons: ['Replace', 'Save as…'],
  });
  expect(cancelText).toBe('Cancel');
  expect(disk.files.get(FILE)).toBe(THEIRS);
  expect(written()).toEqual([]);
  return useDialogStore.getState();
}

it('writes the whole document where its file was removed, and asks nothing', async () => {
  changeOutside(FILE, null);
  await doc.save();
  expect(nodesIn(FILE)).toBe(1);
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: false, busy: null });
  // The file that was removed is let go of, and the new one is the document's
  expect([...handles.values()]).toEqual([{ path: FILE }]);
  await edit();
  await doc.save();
  expect(nodesIn(FILE)).toBe(2);
  expect(written().filter(({ op }) => op === 'saveCommit')).toHaveLength(1);
});

describe('another program’s file there is asked about', () => {
  it('Replace', async () => {
    changeOutside(FILE, THEIRS);
    const saved = doc.save();
    void (await question()).onConfirm?.();
    await saved;
    expect(nodesIn(FILE)).toBe(1);
    expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: false });
  });

  it('Save as…', async () => {
    changeOutside(FILE, THEIRS);
    const saved = doc.save();
    void (await question()).actions?.[0].onAction();
    await saved;
    expect(disk.files.get(FILE)).toBe(THEIRS);
    expect(nodesIn(OTHER)).toBe(1);
    expect(useDocStore.getState()).toMatchObject({ path: OTHER, dirty: false });
  });

  it('Cancel, and it’s asked again at the next Save', async () => {
    changeOutside(FILE, THEIRS);
    for (let time = 0; time < 2; time++) {
      const saved = doc.save();
      (await question()).onCancel?.();
      await saved;
      expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true, busy: null });
    }
    expect(disk.files.get(FILE)).toBe(THEIRS);
  });

  it('not for an agent’s save, which is refused', async () => {
    changeOutside(FILE, THEIRS);
    const refused = await doc.saveTo(null).catch((error: unknown) => docErrorText(error));
    expect(refused).toBe('A.bitsmixer.bineye was changed by another program.');
    expect(useDialogStore.getState().open).toBe(false);
    expect(disk.files.get(FILE)).toBe(THEIRS);
    expect(useDocStore.getState().dirty).toBe(true);
  });
});

it('a drive that is gone is an error, never a file that isn’t there', async () => {
  away.add(FILE);
  await expect(doc.save()).rejects.toMatchObject({ reason: 'ioError' });
  expect(written()).toEqual([]);
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true });
  away.clear();
  await doc.save();
  expect(useDocStore.getState().dirty).toBe(false);
});

it.each([null, THEIRS])('whichever step fails (%s), the next Save writes it', async theirs => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const stop = useDialogStore.subscribe(({ open, onConfirm }) => {
    if (open) queueMicrotask(() => void onConfirm?.());
  });
  let failures = 0;
  for (let at = 1, nodes = 1, reached = true; reached; at++, nodes++) {
    changeOutside(FILE, theirs);
    Object.assign(calls, { made: 0, at });
    const failed = await doc.save().then(
      () => false,
      () => true
    );
    reached = calls.made >= at;
    Object.assign(calls, { made: 0, at: 0 });
    if (failed) {
      failures++;
      // Only the working copy may still be there
      if (!useDocStore.getState().dirty) expect(nodesIn(FILE)).toBe(nodes);
      useDocStore.getState().set({ busy: null });
      await doc.save();
    }
    expect(nodesIn(FILE)).toBe(nodes);
    expect([...disk.files.keys()].filter(name => name.endsWith('.part'))).toEqual([]);
    await edit();
  }
  stop();
  expect(failures).toBeGreaterThan(3);
});
