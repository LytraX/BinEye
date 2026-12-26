/**
 * The error page's *Start with an empty session*, over BitsMixer's document on the desktop and the
 * web: the page after it, and the ones after that. Each page loads the app's modules anew
 */
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import type * as Containers from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import type * as WebHost from './web-host-test-utils';

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const PLACE = 'bineye.bitsmixer.session';
const KEPT = (name: string) => `Your unsaved work in ${name} is kept`;

jest.mock('@features/examples', () => ({ readExampleDocument: jest.fn() }));

/** What is kept between the pages: the files, and the host or the browser that has them */
let mockDesktop: typeof DesktopHost;
let mockWeb: typeof WebHost;
let mockContainers: typeof Containers;
let others: string[];
/** Ends the page shown: nothing of it runs on */
let leave: () => void = () => undefined;

/** The app loads, and BitsMixer opens */
async function page() {
  leave();
  mockWeb.closeTab(mockWeb.page.tab++);
  mockDesktop.handles.clear();
  jest.resetModules();
  jest.doMock('./container-test-utils', () => mockContainers);
  jest.doMock('./desktop-host-test-utils', () => mockDesktop);
  jest.doMock('./web-host-test-utils', () => mockWeb);
  jest.doMock('@shared/tools/bitsmixer/client/desktop', () => ({
    ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
    hasDesktopHost: () => mockContainers.host.desktop,
    hostMatch: () => Promise.resolve('same'),
  }));
  jest.doMock('@/bitsmixer/engine/runtime', () => ({
    runtime: (mockContainers.host.desktop ? mockDesktop : mockWeb).runtime,
  }));
  await import('@i18n');
  const { startEmpty } = await import('@features/index-controller/start-empty');
  const { Documents } = await import('./document');
  const { useDocStore } = await import('@/bitsmixer/stores/doc-store');
  const { useSheetStore } = await import('@/bitsmixer/stores/sheet-store');
  const { flushHistory } = await import('@/bitsmixer/stores/history');
  const record = await import('./session-record');
  const words = await import('@/words/stores');
  const doc = new Documents();
  leave = () => doc.retire();
  doc.start();
  await doc.flush();
  const state = useDocStore.getState;
  return {
    ...{ doc, startEmpty, state, record, words },
    nodes: () => useSheetStore.getState().nodes.length,
    says: () => state().message?.text ?? null,
    edit() {
      useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      flushHistory();
    },
    openNow: () => doc.openWaiting(state().message?.waiting ?? ''),
    discardNow: () => doc.discardWaiting(state().message?.waiting ?? ''),
  };
}
type Page = Awaited<ReturnType<typeof page>>;

const keys = () => Object.keys(localStorage).filter(key => key.startsWith(PLACE));
const inFile = async () => {
  const { createManifest, serializeManifest } = await import('@shared/format/bitsmixer');
  return serializeManifest(createManifest('doc-0123456789abcdef0123456789abcdef'));
};
/** The user's file on the web, one handle */
const handle = {
  kind: 'file',
  name: 'A.bitsmixer.bineye',
  isSameEntry: (other: unknown) => Promise.resolve(other === handle),
} as unknown as FileSystemFileHandle;

async function openFile(on: Page, asked = true): Promise<void> {
  if (mockContainers.host.desktop) {
    mockDesktop.approve(FILE);
    return on.doc.openPath(FILE, asked);
  }
  return on.doc.openFile(mockWeb.fileOf(handle.name, await inFile()), handle, asked);
}

beforeAll(async () => {
  mockContainers = await import('./container-test-utils');
  mockDesktop = await import('./desktop-host-test-utils');
  mockWeb = await import('./web-host-test-utils');
});
beforeEach(async () => {
  mockDesktop.resetDesktopHost();
  mockWeb.resetWebHost();
  localStorage.clear();
  sessionStorage.clear();
  others = [];
  window.bineye = { otherWindows: () => others };
  mockDesktop.disk.files.set(FILE, await inFile());
});
afterEach(() => {
  leave();
  delete (window as Partial<Window>).bineye;
  jest.useRealTimers();
});

describe.each(['desktop', 'web'])('%s', on => {
  beforeEach(() => void (mockContainers.host.desktop = on === 'desktop'));

  it.each([
    ['an untitled document', 'Untitled.bitsmixer.bineye'],
    ['a file’s document', 'A.bitsmixer.bineye'],
  ])('%s with unsaved work: opens when the user asks, not by itself', async (what, name) => {
    const stopped = await page();
    if (what.startsWith('a file')) await openFile(stopped);
    // Its last change isn't written yet
    stopped.edit();
    await stopped.startEmpty();
    for (let start = 0; start < 2; start++) {
      const empty = await page();
      expect([empty.nodes(), empty.says(), empty.state().dirty]).toEqual([0, KEPT(name), false]);
    }
    const now = await page();
    await now.openNow();
    const work = { name, dirty: true, message: null };
    expect(now.nodes()).toBe(1);
    expect(now.state()).toMatchObject(work);
    const later = await page();
    expect(later.nodes()).toBe(1);
    expect(later.state()).toMatchObject(work);
    // Saved or discarded, it's over
    await later.doc.newDocument();
    expect((await page()).says()).toBeNull();
    expect(keys()).toEqual([PLACE]);
  });

  it('a file’s document with unsaved work: opened from its file, nothing waits any more', async () => {
    const stopped = await page();
    await openFile(stopped);
    stopped.edit();
    await stopped.startEmpty();
    const next = await page();
    await openFile(next);
    expect(next.nodes()).toBe(1);
    expect(next.state()).toMatchObject({ dirty: true, message: null });
    expect((await page()).says()).toBeNull();
    expect(keys()).toEqual([PLACE]);
  });

  it('discarded: the work goes, its file and other work stay', async () => {
    const first = await page();
    await openFile(first);
    first.edit();
    await first.startEmpty();
    const second = await page();
    second.edit();
    await second.startEmpty();
    const next = await page();
    expect(next.says()).toBe(KEPT('A.bitsmixer.bineye'));
    await next.discardNow();
    expect(next.says()).toBe(KEPT('Untitled.bitsmixer.bineye'));
    await openFile(next);
    expect(next.nodes()).toBe(0);
    expect(next.state()).toMatchObject({ name: 'A.bitsmixer.bineye', dirty: false });
    const last = await page();
    await last.discardNow();
    expect(last.says()).toBeNull();
    expect((await page()).says()).toBeNull();
    expect(keys()).toEqual([PLACE]);
  });

  it('discarded when another window has opened it by now: its changes stay', async () => {
    const stopped = await page();
    await openFile(stopped);
    stopped.edit();
    await stopped.startEmpty();
    const next = await page();
    const { waiting = '' } = next.state().message ?? {};
    await openFile(next);
    await next.doc.discardWaiting(waiting);
    expect((await page()).state()).toMatchObject({ name: 'A.bitsmixer.bineye', dirty: true });
  });

  it('is still said at a start that opens another document', async () => {
    const stopped = await page();
    stopped.edit();
    await stopped.startEmpty();
    await openFile(await page());
    const next = await page();
    expect(next.state()).toMatchObject({ name: 'A.bitsmixer.bineye', dirty: false });
    expect(next.says()).toBe(KEPT('Untitled.bitsmixer.bineye'));
  });

  it('a document with nothing unsaved isn’t opened again', async () => {
    const stopped = await page();
    await openFile(stopped);
    await stopped.startEmpty();
    expect(keys()).toEqual([]);
    const next = await page();
    expect(next.state()).toMatchObject({ isNew: true, message: null });
  });

  it('the page that stopped writes nothing more', async () => {
    const stopped = await page();
    stopped.edit();
    await stopped.startEmpty();
    const kept = JSON.stringify(localStorage);
    stopped.edit();
    await stopped.doc.flush(true);
    await stopped.doc.newDocument();
    expect(JSON.stringify(localStorage)).toBe(kept);
  });

  it('a document that doesn’t answer is put aside as it was last written', async () => {
    const stopped = await page();
    stopped.edit();
    await stopped.doc.flush(true);
    stopped.record.onPutAside(() => new Promise<void>(() => undefined));
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const done = stopped.startEmpty();
    await jest.advanceTimersByTimeAsync(2000);
    await done;
    jest.useRealTimers();
    const next = await page();
    await next.openNow();
    expect(next.nodes()).toBe(1);
  });

  it('work put aside twice waits once, behind other work', async () => {
    const first = await page();
    first.edit();
    await first.startEmpty();
    const second = await page();
    second.edit();
    second.edit();
    await second.startEmpty();
    // The first stops the window again
    const third = await page();
    await third.openNow();
    expect(third.nodes()).toBe(1);
    await third.startEmpty();
    const last = await page();
    expect(keys().filter(key => key.includes('.aside.'))).toHaveLength(2);
    await last.openNow();
    expect(last.nodes()).toBe(2);
  });
});

describe('unsaved work in Words', () => {
  afterEach(() => history.replaceState(null, '', '/'));
  const sheets = (on: Page) => on.words.useDocumentStore.getState().sheetOrder.length;
  const work = async (tool: string) => {
    history.replaceState(null, '', `/tools/${tool}`);
    const one = await page();
    one.words.newDocument();
    one.words.addSheet('calculator');
    await one.words.flushSession();
    return one;
  };

  it('is back at the start after the empty one, when BitsMixer stopped', async () => {
    const stopped = await work('bitsmixer');
    const count = sheets(stopped);
    await stopped.startEmpty();
    const starts = [sheets(await page()), sheets(await page()), sheets(await page())];
    expect(starts).toEqual([0, count, count]);
  });

  it('stays a backup when Words stopped', async () => {
    const stopped = await work('words');
    await stopped.startEmpty();
    expect([sheets(await page()), sheets(await page())]).toEqual([0, 0]);
    expect(Object.keys(localStorage).filter(key => key.includes('.crashed.'))).toHaveLength(1);
  });

  it('doesn’t come back when another tab goes on with it', async () => {
    const other = await work('bitsmixer');
    const stopped = await page();
    await stopped.startEmpty();
    other.words.addSheet('number');
    await other.words.flushSession();
    expect(Object.keys(localStorage).filter(key => key.includes('.left.'))).toEqual([]);
  });

  it('of two of the web’s tabs isn’t left when one writes over the other’s', async () => {
    const one = await work('words');
    const two = await work('words');
    one.words.addSheet('number');
    await one.words.flushSession();
    two.words.addSheet('number');
    await two.words.flushSession();
    expect(Object.keys(localStorage).filter(key => key.includes('.left.'))).toEqual([]);
  });
});

describe('beside another window', () => {
  beforeEach(() => {
    mockContainers.host.desktop = true;
    others = ['w2'];
  });
  const theirs = JSON.stringify({
    ...{ docId: 'doc-other', name: 'B.bitsmixer.bineye', path: 'C:\\Cases\\B.bitsmixer.bineye' },
    ...{ dirty: true, work: true },
  });

  it('that window’s record stays, and what it took the place of is offered, not opened', async () => {
    const stopped = await page();
    stopped.edit();
    await stopped.doc.flush(true);
    // The other window opened a file after it, and left this one's work for a later start
    const mine = localStorage.getItem(PLACE) ?? '';
    stopped.record.bmPlace.leave((JSON.parse(mine) as { docId: string }).docId, mine);
    localStorage.setItem(PLACE, theirs);
    await stopped.startEmpty();
    expect(localStorage.getItem(PLACE)).toBe(theirs);
    expect(keys().filter(key => key.includes('.left.'))).toEqual([]);
    localStorage.removeItem(PLACE);
    others = [];
    const next = await page();
    expect([next.nodes(), next.says()]).toEqual([0, KEPT('Untitled.bitsmixer.bineye')]);
  });

  it('a page that stopped before it wrote anything leaves the record to that window', async () => {
    localStorage.setItem(PLACE, theirs);
    const stopped = await page();
    await stopped.startEmpty();
    expect(localStorage.getItem(PLACE)).toBe(theirs);
  });
});

it('Words starts empty too, and what another window left waits for the start after', async () => {
  mockContainers.host.desktop = true;
  const stopped = await page();
  stopped.words.newDocument();
  stopped.words.addSheet('number');
  await stopped.words.flushSession();
  stopped.words.addSheet('calculator');
  const session = localStorage.getItem('bineye.session') ?? '';
  const left = session.replace('"isUnsaved":false', '"isUnsaved":true');
  localStorage.setItem('bineye.session.left.other', left);
  const sheets = (on: Page) => on.words.useDocumentStore.getState().sheetOrder.length;
  const count = sheets(stopped) - 1;
  await stopped.startEmpty();
  expect(sheets(await page())).toBe(0);
  expect(sheets(await page())).toBe(count);
});
