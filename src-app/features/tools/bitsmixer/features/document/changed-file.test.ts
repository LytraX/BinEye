/**
 * The desktop's Save over the document's file, which another program may have changed: only other
 * contents are asked about, whenever they came and however they were put there
 */
import '@i18n';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { answering, asked } from './changed-file-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import {
  approve,
  changeOutside,
  client,
  containerOf,
  contentWith,
  disk,
  fixed,
  ops,
  resetDesktopHost,
  writeInPlace,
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
const ENTRY = 'sources/src-1/1.bin';
const REFUSED = 'A.bitsmixer.bineye was changed by another program.';
let doc: Documents;
let unsubscribe: () => void;

/** The document with nodes whose value is in the file */
function content(extra = 0): string {
  const manifest = createManifest('b1946ac9-2ec3-4d5a-8f5b-9a0d6c1f7e11');
  const source = {
    ...{ id: 'src-1', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'text' },
    ...{ size: 5, entry: ENTRY, masking: null },
  };
  const nodes = Array.from({ length: 1 + extra }, (_, i) => ({
    ...{ id: `n${i + 1}`, type: 'input', typeVersion: 1, x: 0, y: 90 * i, source: 'src-1' },
  }));
  const sheets = [{ ...manifest.sheets[0], nodes }];
  const whole = { ...manifest, sheets, sources: [source] };
  return contentWith(serializeManifest(whole as never), new Map([[ENTRY, 'Mine!']]));
}

beforeEach(async () => {
  resetDesktopHost();
  unsubscribe = answering();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, content());
  disk.times.set(FILE, 1_700_000_000_000);
  approve(FILE);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  await edit();
});
afterEach(() => {
  doc.retire();
  unsubscribe();
  jest.restoreAllMocks();
});

async function edit(): Promise<void> {
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 300, y: 0 });
  flushHistory();
  await doc.flush();
}
async function restart(): Promise<void> {
  doc.retire();
  doc = new Documents();
  doc.start();
  await doc.flush();
}
const inFile = () => containerOf(disk.files.get(FILE) ?? '');
const nodesInFile = () =>
  (JSON.parse(inFile().manifest) as { sheets: { nodes: unknown[] }[] }).sheets[0].nodes.length;
/** The next Save has nothing to ask about, and everything is in the file */
async function goesOn(nodes: number): Promise<void> {
  const { times } = asked;
  await edit();
  await doc.save();
  expect(asked.times).toBe(times);
  expect(nodesInFile()).toBe(nodes);
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: false, busy: null });
}

const same = () => disk.files.get(FILE) ?? '';

it('Save pressed several times asks once', async () => {
  changeOutside(FILE, content(2));
  const theirs = same();
  asked.answer = 'Cancel';
  await Promise.all([doc.save(), doc.save(), doc.save()]);
  expect(asked.times).toBe(1);
  expect(same()).toBe(theirs);
  asked.answer = 'Replace';
  await Promise.all([doc.save(), doc.save()]);
  expect(asked.times).toBe(2);
  await goesOn(3);
});

const later = (ms: number) => disk.times.set(FILE, (disk.times.get(FILE) ?? 0) + ms);

describe.each([
  ['while the document is open', () => Promise.resolve()],
  ['after a restart with unsaved changes', restart],
])('%s', (_, between) => {
  it.each([
    ['written into', () => writeInPlace(FILE, content(2))],
    ['replaced', () => changeOutside(FILE, content(2))],
    ['removed and made again', () => (changeOutside(FILE, null), disk.files.set(FILE, content(2)))],
  ])('a file that was %s is asked about', async (_, change) => {
    change();
    const theirs = same();
    await between();
    asked.answer = 'Cancel';
    for (const times of [1, 2]) {
      await doc.save();
      expect(asked.times).toBe(times);
      expect(same()).toBe(theirs);
      expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true, busy: null });
    }
    await expect(doc.saveTo(null).catch(docErrorText)).resolves.toBe(REFUSED);
    await expect(doc.saveTo(FILE).catch(docErrorText)).resolves.toBe(REFUSED);
    expect(same()).toBe(theirs);
    expect(asked.times).toBe(2);
    asked.answer = 'Replace';
    await doc.save();
    expect(asked.times).toBe(3);
    expect(nodesInFile()).toBe(2);
    expect(inFile().entries.get(ENTRY)).toBe('Mine!');
    await goesOn(3);
  });

  it.each([
    ['written again with the same contents', () => writeInPlace(FILE, same())],
    ['put there again by a sync', () => changeOutside(FILE, same())],
    ['given a later time', () => later(2000)],
    ['given an earlier time', () => later(-3_600_000)],
    ['left alone', () => undefined],
  ])('a file that was %s is not', async (_, change) => {
    change();
    await between();
    await doc.save();
    expect(asked.times).toBe(0);
    expect(nodesInFile()).toBe(2);
    expect(inFile().entries.get(ENTRY)).toBe('Mine!');
    later(1000);
    await goesOn(3);
  });
});

it('a copy of unsaved changes from a release that kept no mark asks nothing', async () => {
  for (const note of disk.notes.values()) delete note.mark;
  writeInPlace(FILE, content(2));
  await restart();
  await doc.save();
  expect(asked.times).toBe(0);
  expect(nodesInFile()).toBe(2);
});

it('the changes of two starts are still those over the file as it was', async () => {
  writeInPlace(FILE, content(2));
  for (let start = 0; start < 2; start++) {
    await restart();
    await edit();
  }
  await doc.save();
  expect(asked.times).toBe(1);
});

describe('changed between the look and the write', () => {
  it('as it is appended to', async () => {
    const { docInfo } = client;
    jest.spyOn(client, 'docInfo').mockImplementationOnce(doc => docInfo(doc));
    jest.spyOn(client, 'docInfo').mockImplementationOnce(doc => {
      writeInPlace(FILE, content(2));
      return docInfo(doc);
    });
    asked.answer = 'Cancel';
    await doc.save();
    expect(asked.times).toBe(1);
    expect(same()).toBe(content(2));
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
  });

  it('as it is replaced, and again after the answer', async () => {
    const { docCompact } = client;
    let others = 2;
    jest.spyOn(client, 'docCompact').mockImplementation(async (...args) => {
      const made = await docCompact(...args);
      if (others < 5) writeInPlace(FILE, content(others++));
      return made;
    });
    changeOutside(FILE, content(1));
    await doc.save();
    expect(asked.times).toBe(4);
    expect(nodesInFile()).toBe(2);
    await goesOn(3);
  });
});

it('Save as… over the own file writes it, with no question of ours', async () => {
  const showSaveDialog = jest.fn(() => Promise.resolve({ success: true, path: FILE }));
  Object.assign(window, { showSaveDialog });
  for (const change of [writeInPlace, changeOutside]) {
    change(FILE, content(4));
    await doc.saveAs();
    expect(nodesInFile()).toBe(useSheetStore.getState().nodes.length);
    expect(same()).not.toBe(content(4));
    await edit();
  }
  Reflect.deleteProperty(window, 'showSaveDialog');
  expect(asked.times).toBe(0);
});

describe('a value whose bytes were written over', () => {
  const message = () => useDocStore.getState().message?.text;
  const broken = () => {
    const { manifest, entries } = containerOf(content(2));
    writeInPlace(FILE, contentWith(manifest, entries, new Set([ENTRY])));
  };
  const SAID = /has lost its value: the file was saved without it$/;

  it('is in no file, and the save says which it was', async () => {
    broken();
    await doc.save();
    expect(nodesInFile()).toBe(2);
    expect(inFile()).toMatchObject({ entries: new Map(), damaged: new Set() });
    expect(message()).toMatch(SAID);
  });

  it('is not in the file of Save as… either', async () => {
    const other = 'C:\\Cases\\B.bitsmixer.bineye';
    approve(other);
    const showSaveDialog = jest.fn(() => Promise.resolve({ success: true, path: other }));
    Object.assign(window, { showSaveDialog });
    broken();
    const theirs = same();
    asked.answer = 'Save as…';
    await doc.save();
    Reflect.deleteProperty(window, 'showSaveDialog');
    expect(same()).toBe(theirs);
    expect(containerOf(disk.files.get(other) ?? '')).toMatchObject({ entries: new Map() });
    expect(message()).toMatch(SAID);
  });

  it('nothing goes after it where the file can’t be replaced', async () => {
    broken();
    const theirs = same();
    fixed.add(FILE);
    await expect(doc.save()).rejects.toMatchObject({ reason: 'cannot-replace' });
    expect(same()).toBe(theirs);
    expect(useDocStore.getState()).toMatchObject({ dirty: true, busy: null });
  });
});

it('only a Save that has to compare reads the file’s contents again', async () => {
  ops.length = 0;
  await doc.save();
  const looks = ops.filter(({ op }) => op === 'sameFile');
  expect(looks.length).toBeGreaterThan(0);
  expect(looks.slice(0, -1).every(({ was }) => was)).toBe(true);
});
