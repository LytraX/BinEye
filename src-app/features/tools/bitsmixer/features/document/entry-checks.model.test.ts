/**
 * Values that something damaged in the document's file, over random steps of the desktop while their
 * entries are checked: edits, steps undone, copies, saves, other documents. At any moment only a
 * value that is damaged is said to be, and each one is once its check has ended.
 */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import { createManifest, isEmbedded, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { refWithPatch, valueWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { hostStorage } from '@utils/store/host-storage';
import '@utils/blob-test-utils';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { isDamaged } from '@/bitsmixer/stores/damaged-values';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  checking,
  containerOf,
  contentWith,
  disk,
  hexOfText,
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

const FILES = ['C:\\Cases\\A.bitsmixer.bineye', 'C:\\Cases\\B.bitsmixer.bineye'];
const BROKEN = 'C:\\Cases\\Broken.bitsmixer.bineye';
/** Past what a source holds itself, so it's an entry, and more than one step of a check */
const LONG = ' and much more'.repeat(400);
/** What a damaged value begins with, until it's edited or replaced */
const DAMAGE = '!';
const sheet = useSheetStore.getState;
let doc: documentModule.Documents;
let made = 0;
/** The damaged values that were said, over all seeds */
let seen = 0;

/** `ms` later on the test's clock, once everything that waits for no timer is done */
const settle = async (ms = 0) => {
  await jest.advanceTimersByTimeAsync(ms);
  flushHistory();
};
const inputs = () => sheet().nodes.flatMap(n => (n.kind === 'input' ? [n] : []));
const sourceOf = (id: string) => inputs().find(n => n.id === id)?.source ?? '';
const refs = () => Object.values(useSourceStore.getState().sources).map(({ ref }) => ref);

function type(id: string): void {
  setTyped(sourceOf(id), hexOfText(`v${++made}${LONG}`), 'text');
  flushHistory();
}
function add(): void {
  type(sheet().addNode({ kind: 'input' }, { x: 0, y: 0 }));
}
/** An edit that is kept over the entry until a save */
function edit(id: string): void {
  const source = useSourceStore.getState().sources[sourceOf(id)];
  const { ref, value, size } = source;
  if (!isEmbedded(ref) || !value || !('entry' in value) || value.patch) return;
  const patch = [{ at: 0, delete: 1, hex: hexOfText(`edit${++made}`) }];
  const next = (size ?? 0) - 1 + patch[0].hex.length / 2;
  useSourceStore.getState().put(ref.id, {
    ...source,
    ref: refWithPatch(ref, patch, next),
    value: valueWithPatch(value, patch),
    size: next,
  });
  flushHistory();
}
/** Another program changes the first byte of some of the file's entries */
function damage(path: string, isChosen: () => boolean): void {
  const { manifest, entries, damaged } = containerOf(disk.files.get(path) ?? '');
  for (const [name, text] of entries) {
    if (damaged.has(name) || !isChosen()) continue;
    entries.set(name, DAMAGE + text.slice(1));
    damaged.add(name);
  }
  disk.files.set(path, contentWith(manifest, entries, damaged));
}

const said = () =>
  inputs().flatMap(({ id }) =>
    isDamaged(useSourceStore.getState().sources[sourceOf(id)]) ? id : []
  );
const areDamaged = () =>
  inputs().flatMap(({ id }) => (readValue(sourceOf(id))?.startsWith(DAMAGE) ? id : []));

async function begin(): Promise<void> {
  // How far a check is depends on its pauses, and those on nothing but the steps
  jest.useFakeTimers();
  checking.answered = [];
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  for (const path of FILES)
    disk.files.set(path, contentWith(serializeManifest(createManifest()), new Map()));
  disk.files.set(BROKEN, '{}');
  approve(...FILES, BROKEN);
  doc = new documentModule.Documents();
  jest.replaceProperty(documentModule, 'documents', doc);
  doc.start();
  await doc.flush();
  await doc.openPath(FILES[0]);
}
let release: (() => void) | null = null;
function letGo(): void {
  release?.();
  release = null;
  checking.wait = null;
}
afterEach(() => {
  letGo();
  doc.retire();
  jest.useRealTimers();
  Reflect.deleteProperty(window, 'showSaveDialog');
});

const STEPS = [
  ...['add', 'type', 'edit', 'duplicate', 'delete', 'undo', 'undo', 'redo', 'keep', 'save'],
  ...['saveAs', 'open', 'open', 'open', 'openBroken', 'hold', 'hold', 'known', 'pause'],
];

it.each(Array.from({ length: 12 }, (_, i) => i + 1))('only damaged ones, seed %i', async seed => {
  await begin();
  const rng = new Rng(seed * 6271);
  let path = FILES[0];
  for (let i = 0; i < 3; i++) add();
  for (let step = 0; step < 30; step++) {
    const some = inputs().flatMap(({ id }) => (rng.next() < 0.5 ? id : []));
    const what = rng.pick(STEPS);
    if (what === 'add') add();
    else if (what === 'type' && some.length) type(some[0]);
    else if (what === 'edit' && some.length) edit(some[0]);
    else if (what === 'duplicate' && some.length) sheetCopies.duplicate(some);
    else if (what === 'delete') sheet().removeNodes(some);
    else if (what === 'undo' || what === 'redo') applyHistory(what);
    else if (what === 'keep') await doc.flush();
    else if (what === 'save') await doc.save();
    else if (what === 'saveAs') {
      path = rng.pick(FILES);
      const chosen: DialogResult = { success: true, path };
      Object.assign(window, { showSaveDialog: () => Promise.resolve(chosen) });
      await doc.saveAs();
    } else if (what === 'open') {
      await doc.save();
      path = rng.pick(FILES);
      damage(path, () => rng.next() < 0.4);
      checking.answered = [];
      await doc.openPath(path);
    } else if (what === 'openBroken') {
      // What was still being checked begins again
      checking.answered = [];
      await expect(doc.openPath(BROKEN)).rejects.toThrow('This isn’t a BitsMixer sheet');
      expect(useDocStore.getState().path).toBe(path);
    } else if (what === 'hold' && !release) {
      // The next step waits in the engine, with whatever the user does meanwhile
      checking.wait = new Promise(done => (release = done));
      void doc.checks.known(refs());
    } else if (what === 'pause') await settle(BUSY_PAUSE_MS);
    else if (what === 'known') {
      letGo();
      await settle();
      await doc.checks.known(refs());
      expect([step, what, said()]).toEqual([step, what, areDamaged()]);
      seen += said().length;
    }
    await settle();
    const wrongly = said().filter(id => !areDamaged().includes(id));
    expect([step, what, wrongly]).toEqual([step, what, []]);
    // Once for each entry of the file that was opened, wherever a save took it meanwhile. A step that
    // was under way as the entry moved gave nothing, and is made again
    const begun = checking.answered.flatMap(({ entry, at }) => (at === 0 ? entry : []));
    expect([step, what, begun]).toEqual([step, what, [...new Set(begun)]]);
  }
  letGo();
  await doc.checks.known(refs());
  expect(said()).toEqual(areDamaged());
});

it('some of them were damaged', () => expect(seen).toBeGreaterThan(5));
