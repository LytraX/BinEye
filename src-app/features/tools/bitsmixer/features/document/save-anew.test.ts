/**
 * The desktop's Save that writes the document's file anew: when it does, what it does where the
 * file can't be replaced, and that a window killed at any moment of it loses nothing
 */
import '@i18n';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { calls, compaction, containerOf, contentWith, waste } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  changeOutside,
  client,
  disk,
  fixed,
  handles,
  killed,
  ops,
  resetDesktopHost,
} from './desktop-host-test-utils';
import { Documents } from './document';
import { docErrorText } from './document-errors';
import { SHOW_PROGRESS_MS } from './document-limits';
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
const OLD = {
  kind: 'info',
  text: 'Saved, but what you removed is still in the file. Use Save as… to make a file without it.',
};
let doc: Documents;
let warned: jest.SpyInstance;

/** A sheet from its file, with a node added since */
beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE);
  warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  await edit();
});
afterEach(() => {
  doc.retire();
  compaction.during = null;
  jest.restoreAllMocks();
});

async function edit(): Promise<void> {
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  flushHistory();
  await doc.flush();
}
const manifestOf = (content = '') =>
  JSON.parse(containerOf(content).manifest) as { sheets: { nodes: unknown[] }[] };
const nodesInFile = () => manifestOf(disk.files.get(FILE)).sheets[0].nodes.length;
const isAnew = () => ops.some(({ op }) => op === 'saveCommit');
const beside = () => [...disk.files.keys()].filter(name => name.endsWith('.part'));

it.each([
  ['a little', 200_000, false],
  ['too much', 251_000, true],
  ['too much of a small file, but little', 60_000, false, 100_000],
  ['too much of a large file', 300 * 1024 * 1024, true],
])('with %s in the file that nothing uses', async (_, dead, anew, of = 1_000_000) => {
  Object.assign(waste, { bytes: dead, of });
  await doc.save();
  expect(isAnew()).toBe(anew);
  expect(nodesInFile()).toBe(1);
  expect(beside()).toEqual([]);
  expect([...disk.work.keys()]).toEqual([]);
  // Only the file that has the name is open, and the next save goes there
  expect([...handles.values()]).toEqual([{ path: FILE }]);
  expect(useDocStore.getState()).toMatchObject({ dirty: false, busy: null, message: null });
  await edit();
  await doc.save();
  expect(nodesInFile()).toBe(2);
});

it('what was taken out has to go: the next Save alone writes the file anew', async () => {
  await doc.leaveNothingOld();
  // Told to the next start, and never to the file
  const [work] = disk.work.values();
  expect(manifestOf(work)).toHaveProperty('saveAnew', true);
  ops.length = 0;
  await doc.save();
  expect(isAnew()).toBe(true);
  expect(manifestOf(disk.files.get(FILE))).not.toHaveProperty('saveAnew');
  ops.length = 0;
  await edit();
  await doc.save();
  expect(isAnew()).toBe(false);
  expect(warned).not.toHaveBeenCalled();
});

it.each([
  ['by the next start', false],
  ['by the file, opened again', true],
])('that is kept until then, %s', async (_, byFile) => {
  await doc.leaveNothingOld();
  doc.retire();
  killed()();
  if (byFile) hostStorage.removeItem(BM_SESSION_KEY);
  doc = new Documents();
  doc.start();
  await doc.flush();
  if (byFile) await doc.openPath(FILE);
  await doc.flush();
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true });
  await edit();
  ops.length = 0;
  await doc.save();
  expect(isAnew()).toBe(true);
  expect(nodesInFile()).toBe(2);
  expect(manifestOf(disk.files.get(FILE))).not.toHaveProperty('saveAnew');
});

describe('a file that nothing can take the place of is appended to', () => {
  it.each([
    ['from the start', () => void fixed.add(FILE)],
    ['at the end', () => void (compaction.during = () => fixed.add(FILE))],
    [
      'as the disk has no room for both',
      () => void jest.spyOn(client, 'docCompact').mockRejectedValue(new Error('no room')),
    ],
  ])('%s', async (_, happens) => {
    waste.bytes = 900_000;
    happens();
    await doc.save();
    expect(nodesInFile()).toBe(1);
    expect(beside()).toEqual([]);
    // Nobody asked for the old bytes to go
    expect(useDocStore.getState()).toMatchObject({ dirty: false, busy: null, message: null });
  });

  it('and what was taken out is said to be there, until a save that leaves it behind', async () => {
    await doc.leaveNothingOld();
    fixed.add(FILE);
    await doc.save();
    expect(nodesInFile()).toBe(1);
    expect(useDocStore.getState()).toMatchObject({ dirty: false, message: OLD });
    fixed.clear();
    await edit();
    ops.length = 0;
    await doc.save();
    expect(isAnew()).toBe(true);
    expect(useDocStore.getState().message).toBeNull();
  });

  it('but never when it has lost its name meanwhile', async () => {
    waste.bytes = 900_000;
    compaction.during = () => {
      compaction.during = null;
      changeOutside(FILE, 'another program’s');
    };
    const said: unknown = await doc.save().catch((error: unknown) => docErrorText(error));
    expect(said).toBe('A.bitsmixer.bineye was changed by another program.');
    expect(disk.files.get(FILE)).toBe('another program’s');
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
    expect(disk.work.size).toBe(1);
  });
});

it('cancelled, the file and the changes are as they were', async () => {
  const before = disk.files.get(FILE);
  waste.bytes = 900_000;
  let time = 0;
  jest.spyOn(performance, 'now').mockImplementation(() => (time += SHOW_PROGRESS_MS));
  compaction.during = () => useDocStore.getState().progress?.cancel?.();
  await doc.save();
  expect(disk.files.get(FILE)).toBe(before);
  expect(beside()).toEqual([]);
  expect(disk.work.size).toBe(1);
  const now = { dirty: true, busy: null, progress: null, message: null };
  expect(useDocStore.getState()).toMatchObject(now);
  compaction.during = null;
  await doc.save();
  expect(nodesInFile()).toBe(1);
});

it('killed before any step, the next start has every change', async () => {
  waste.bytes = 900_000;
  let nodes = 1;
  let isReached = true;
  for (let at = 1; isReached; at++) {
    let restart: (() => void) | undefined;
    let made = 0;
    calls.seen = () => {
      if (++made === at) restart = killed();
    };
    await doc.leaveNothingOld();
    await doc.save();
    calls.seen = () => undefined;
    isReached = restart !== undefined;
    doc.retire();
    restart?.();
    doc = new Documents();
    doc.start();
    await doc.flush();
    expect(useSheetStore.getState().nodes).toHaveLength(nodes);
    expect(useDocStore.getState().reopen).toBeNull();
    await edit();
    nodes++;
  }
  expect(nodes).toBeGreaterThan(20);
});

it('whichever step fails, the save is done or its changes wait', async () => {
  waste.bytes = 900_000;
  let failures = 0;
  for (let at = 1, nodes = 1, isReached = true; isReached; at++, nodes++) {
    Object.assign(calls, { made: 0, at });
    const failed = await doc.save().then(
      () => false,
      () => true
    );
    isReached = calls.made >= at;
    Object.assign(calls, { made: 0, at: 0 });
    if (failed) {
      failures++;
      if (useDocStore.getState().dirty) expect(disk.work.size).toBe(1);
      useDocStore.getState().set({ busy: null });
      await doc.save();
    }
    expect(nodesInFile()).toBe(nodes);
    expect(beside()).toEqual([]);
    await edit();
  }
  expect(failures).toBeGreaterThan(1);
});
