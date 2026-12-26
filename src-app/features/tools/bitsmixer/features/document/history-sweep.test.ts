/**
 * The desktop's containers of undo's data, left by windows that ended: a start removes those that
 * BinEye recorded, that no window holds and that no unsaved work needs, and touches nothing else.
 */
import '@i18n';
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { hostStorage } from '@utils/store/host-storage';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  busy,
  contentWith,
  disk,
  nameOf,
  ops,
  readValue,
  resetDesktopHost,
} from './desktop-host-test-utils';
import { Documents } from './document';
import { recordHistoryArchive } from './history-archives';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

const KEY = 'bineye.bitsmixer.historyArchives';
const idOf = (digit: string) => `doc-${digit.repeat(32)}`;
const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const recorded = () => JSON.parse(hostStorage.getItem(KEY) ?? '[]') as string[];

beforeEach(() => {
  resetDesktopHost();
  for (const key of [KEY, BM_SESSION_KEY]) hostStorage.removeItem(key);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
});

/** A container as a window that ended left it */
function left(id: string): string {
  disk.work.set(id, contentWith(serializeManifest(createManifest()), new Map([['e', 'old data']])));
  recordHistoryArchive(hostStorage, id);
  return id;
}

async function start(): Promise<Documents> {
  const d = new Documents();
  d.start();
  await d.flush();
  // The sweep isn't waited for
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 0));
  return d;
}

it('removes what it recorded, and nothing else in the folder', async () => {
  const gone = [left(idOf('a')), left(idOf('b'))];
  const others = [idOf('c'), nameOf(idOf('d'), FILE)];
  for (const name of others) disk.work.set(name, 'somebody’s work');
  disk.notes.set(others[1], { doc: idOf('d'), name: 'A', path: FILE });
  await start();
  expect([...disk.work.keys()]).toEqual(others);
  expect([...disk.notes.keys()]).toEqual([others[1]]);
  expect(ops.filter(({ op }) => op === 'workRemove').map(({ doc }) => doc)).toEqual(gone);
  expect(recorded()).toEqual([]);
});

it.each(['CreateFile failed (32)', 'open: Resource busy (another BinEye has it open)'])(
  'leaves one that another window holds (%s) for a later start',
  async refusal => {
    const held = left(idOf('a'));
    busy.set(held, refusal);
    await start();
    expect([[...disk.work.keys()], recorded()]).toEqual([[held], [held]]);
    busy.clear();
    await start();
    expect([[...disk.work.keys()], recorded()]).toEqual([[], []]);
  }
);

it('leaves one that a stored session names', async () => {
  const named = left(idOf('a'));
  const record = { docId: named, name: 'x', path: null, dirty: true, work: true };
  hostStorage.setItem(BM_SESSION_KEY, JSON.stringify(record));
  await start();
  expect(disk.work.has(named)).toBe(true);
});

it('unsaved work has its own copy of what it takes from one', async () => {
  const entry = 'sources/src-1/1.bin';
  const base = createManifest(idOf('f'));
  const read = parseManifest(
    JSON.stringify({
      ...base,
      sheets: [
        { ...base.sheets[0], nodes: [{ id: 'n1', type: 'input', x: 0, y: 0, source: 'src-1' }] },
      ],
      sources: [
        {
          ...{ id: 'src-1', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'text' },
          ...{ size: 9, entry, masking: null },
        },
      ],
    })
  );
  if (!read.success) throw new Error(JSON.stringify(read.error));
  disk.files.set(
    FILE,
    contentWith(serializeManifest(read.manifest), new Map([[entry, 'the value']]))
  );

  const d = await start();
  approve(FILE);
  await d.openPath(FILE);
  useSheetStore.getState().removeNode('n1');
  flushHistory();
  await d.save();
  const [archive] = recorded();
  expect(disk.work.has(archive)).toBe(true);
  applyHistory('undo');
  await d.flush();
  expect(readValue('src-1')).toBe('the value');

  // The window ends without a word: nothing of it runs any more
  jest
    .spyOn(d as unknown as { releaseHistoryArchive(): Promise<void> }, 'releaseHistoryArchive')
    .mockResolvedValue();
  await start();
  expect(disk.work.has(archive)).toBe(false);
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true });
  expect(readValue('src-1')).toBe('the value');
});
