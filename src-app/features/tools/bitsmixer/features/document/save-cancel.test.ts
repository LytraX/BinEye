/** A desktop document's Save As that takes long: its progress, and its Cancel */
import '@i18n';
import type { DialogResult } from '@shared/host/bindings';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { compaction, containerOf, contentWith, hexOfText } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import { alone, approve, client, disk, handles, resetDesktopHost } from './desktop-host-test-utils';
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
const OTHER = 'C:\\Cases\\B.bitsmixer.bineye';
const progress = () => useDocStore.getState().progress;
let doc: Documents;
let time = 0;

beforeEach(async () => {
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  const chosen: DialogResult = { success: true, path: OTHER };
  Object.assign(window, { showSaveDialog: () => Promise.resolve(chosen) });
  jest.spyOn(performance, 'now').mockImplementation(() => time);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  disk.files.set(OTHER, 'what it held');
  approve(FILE, OTHER);
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  flushHistory();
  await doc.flush();
});
afterEach(() => {
  doc.retire();
  compaction.during = null;
  jest.restoreAllMocks();
  Reflect.deleteProperty(window, 'showSaveDialog');
});

/** The first answer comes after a second, so what it says is shown */
function takesLong(): void {
  time = 0;
  const { docCompact } = client;
  jest.spyOn(client, 'docCompact').mockImplementation((...args) => {
    time += SHOW_PROGRESS_MS;
    return docCompact(...args);
  });
}

it('says how far it is only once it takes long, and nothing when it ends', async () => {
  const seen: unknown[] = [];
  compaction.during = () => seen.push(progress());
  await doc.saveAs();
  expect(seen).toEqual([null]);
  expect(disk.files.get(OTHER)).not.toBe('what it held');
  expect(useDocStore.getState()).toMatchObject({ path: OTHER, busy: null, progress: null });
});

it.each(['the user’s', 'an agent’s'])('%s, cancelled: both files are as they were', async who => {
  const before = disk.files.get(FILE);
  const files = [...disk.files.keys()];
  takesLong();
  compaction.during = () => {
    expect(progress()).toMatchObject({ done: 1, total: 2 });
    progress()?.cancel?.();
  };
  const saved = who === 'the user’s' ? doc.saveAs() : doc.saveTo(OTHER);
  const said = await saved.then(
    () => 'nothing',
    (error: unknown) => docErrorText(error)
  );
  expect(said).toBe(who === 'the user’s' ? 'nothing' : 'The save was cancelled.');
  expect(disk.files.get(OTHER)).toBe('what it held');
  expect(disk.files.get(FILE)).toBe(before);
  expect([...disk.files.keys()]).toEqual(files);
  const now = { path: FILE, dirty: true, busy: null, progress: null, message: null };
  expect(useDocStore.getState()).toMatchObject(now);
  // Saved again, it's whole, and only it is open
  compaction.during = null;
  await doc.saveAs();
  const { sheets } = JSON.parse(containerOf(disk.files.get(OTHER) ?? '').manifest) as {
    sheets: { nodes: unknown[] }[];
  };
  expect(sheets[0].nodes).toHaveLength(1);
  expect([...handles.values()]).toEqual([{ path: OTHER }]);
});

it.each([true, false])('the window is closed meanwhile, cancelled: %s', async cancelled => {
  const closeAsks = jest.fn(() => Promise.resolve(null));
  const bineye = { ...window.bineye };
  Object.assign(window, { bineye, closeAsks });
  doc.retire();
  doc = new Documents();
  doc.start();
  await doc.flush();
  takesLong();
  let closed: Promise<unknown> | undefined;
  compaction.during = () => {
    useSheetStore.getState().addNode({ kind: 'input' }, { x: 90, y: 0 });
    flushHistory();
    closed = bineye.beforeClose?.();
    expect(closeAsks).toHaveBeenCalledTimes(1);
    if (cancelled) progress()?.cancel?.();
  };
  await doc.saveAs();
  expect(await closed).toBe(true);
  doc.retire();
  compaction.during = null;
  doc = new Documents();
  doc.start();
  await doc.flush();
  expect(useSheetStore.getState().nodes).toHaveLength(2);
  const path = cancelled ? FILE : OTHER;
  expect(useDocStore.getState()).toMatchObject({ path, dirty: true });
  closeAsks.mockClear();
  await bineye.beforeClose?.();
  expect(closeAsks).not.toHaveBeenCalled();
  delete (window as Partial<Window>).bineye;
  Reflect.deleteProperty(window, 'closeAsks');
});

describe('what is typed while it runs stays', () => {
  const source = () => {
    const input = useSheetStore.getState().nodes.find(({ kind }) => kind === 'input');
    return (input as unknown as { source: string }).source;
  };
  const type = (text: string) => {
    setTyped(source(), hexOfText(text), 'text');
    flushHistory();
  };
  const shown = () => {
    const { ref, value } = useSourceStore.getState().sources[source()];
    return [(ref as { value?: string }).value, value];
  };

  it.each(['cancelled', 'failed', 'whole'])('%s', async end => {
    type('before');
    await doc.flush();
    takesLong();
    compaction.during = () => {
      type('before and after');
      if (end === 'cancelled') progress()?.cancel?.();
      if (end === 'failed') throw new Error('this one fails');
    };
    await (end === 'failed'
      ? expect(doc.saveAs()).rejects.toThrow('this one fails')
      : doc.saveAs());
    compaction.during = null;
    const now = ['before and after', { hex: hexOfText('before and after') }];
    expect(shown()).toEqual(now);
    await doc.save();
    const { manifest } = containerOf(disk.files.get(end === 'whole' ? OTHER : FILE) ?? '');
    expect(manifest).toMatch(/"value": ?"before and after"/);
    expect(shown()).toEqual(now);
  });
});

it.each([
  ['a link has its old path again', null],
  ['a link to a file picked meanwhile stays', 'C:\\Cases\\new\\b.bin'],
])('cancelled: %s', async (_, picked) => {
  jest.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const linked = (absolute: string) => ({
    ref: {
      ...{ id: 'link', kind: 'file' as const, kindVersion: 1, mode: 'linked' as const },
      ...{ name: 'a.bin', follow: 'snapshot' as const },
      path: { absolute, platform: 'windows' as const },
      fingerprint: { size: 1, mtime: null, quick: 'q', content: null },
    },
    state: 'missing' as const,
    size: 1,
    value: null,
  });
  const paths = () => {
    const { ref } = useSourceStore.getState().sources.link;
    return (ref as Partial<ReturnType<typeof linked>['ref']>).path;
  };
  const before = linked('C:\\Cases\\data\\a.bin');
  useSourceStore.getState().put('link', before);
  takesLong();
  compaction.during = () => {
    expect(paths()).toHaveProperty('relative');
    if (picked) useSourceStore.getState().put('link', linked(picked));
    progress()?.cancel?.();
  };
  await doc.saveAs();
  expect(paths()).toEqual(picked ? linked(picked).ref.path : before.ref.path);
});

it('shows no Cancel while the host puts the file in its place', async () => {
  takesLong();
  const seen: unknown[] = [];
  compaction.during = () => seen.push(progress());
  const host = globalThis as unknown as { __bmDocFile: (req: { op: string }) => unknown };
  const { __bmDocFile } = host;
  host.__bmDocFile = req => {
    if (req.op === 'saveCommit') seen.push(progress());
    return __bmDocFile(req);
  };
  await doc.saveAs();
  host.__bmDocFile = __bmDocFile;
  expect(seen).toEqual([expect.objectContaining({ done: 1, total: 2 }), null]);
});

it('cancelled in a folder that allows no other file: it says that the file has a part', async () => {
  alone.add(OTHER);
  takesLong();
  compaction.during = () => progress()?.cancel?.();
  const error: unknown = await doc.saveAs().catch((e: unknown) => e);
  expect(docErrorText(error)).toBe(
    'The save was cancelled. B.bitsmixer.bineye holds only part of the document.'
  );
  expect(useDocStore.getState()).toMatchObject({ path: FILE, dirty: true, progress: null });
});
