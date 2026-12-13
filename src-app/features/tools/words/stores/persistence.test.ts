/**
 * The persistence subscribers (persistence.ts): the debounced session write and its flushes, the
 * unsaved flag, and the VS Code sync with its load guard. VS Code is a fake `acquireVsCodeApi`
 * installed before fresh store modules load (as the session golden test does).
 */
import { serializeDocument } from '@shared/format/words';
import { parseFixture } from './format-test-utils';

const KEY = 'bineye.session';
const FILE = { name: 'Example.words.bineye', path: 'C:\\Users\\me\\Example.words.bineye' };

type Stores = typeof import('./index');

async function freshStores(): Promise<Stores> {
  let stores: Stores | undefined;
  await jest.isolateModulesAsync(async () => {
    stores = await import('./index');
  });
  if (!stores) throw new Error('stores did not load');
  return stores;
}

/** Fresh stores whose document was loaded from VS Code with `revision` (as host.ts does) */
async function freshVscodeStores(revision = 1): Promise<Stores> {
  let stores: Stores | undefined;
  await jest.isolateModulesAsync(async () => {
    stores = await import('./index');
    (await import('@features/tools/words/vscode/channel')).setLoadedRevision(revision);
  });
  if (!stores) throw new Error('stores did not load');
  return stores;
}

type VsCodeState = Record<string, string | undefined>;

function installVsCode() {
  let state: VsCodeState = {};
  const postMessage = jest.fn();
  const setState = jest.fn((next: VsCodeState) => {
    state = next;
  });
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage,
    getState: () => state,
    setState,
  });
  return { postMessage, setState, state: () => state };
}

/** Count localStorage writes of the session */
function countSessionWrites() {
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  return () => setItem.mock.calls.filter(([key]) => key === KEY).length;
}

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).acquireVsCodeApi;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('session', () => {
  it('a burst of edits is written once, 250 ms after the last one', async () => {
    const stores = await freshStores();
    const id = stores.addSheet('number');
    jest.advanceTimersByTime(250);
    const writes = countSessionWrites();

    for (let i = 0; i < 10; i++) {
      stores.useDocumentStore.getState().setNumberValue(id, BigInt(i + 1));
      jest.advanceTimersByTime(100);
    }
    expect(writes()).toBe(0);

    jest.advanceTimersByTime(150);
    expect(writes()).toBe(1);
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as {
      document: { sheets: { int: string }[] };
    };
    expect(stored.document.sheets[0].int).toBe('0xa');
  });

  it('view state changes are written too', async () => {
    const stores = await freshStores();
    const id = stores.addSheet('number');
    jest.advanceTimersByTime(250);

    stores.useViewStateStore.getState().setVerticalScroll(id, 42);
    jest.advanceTimersByTime(250);
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as {
      view: { sheets: Record<string, { scroll: { vertical: number } }> };
    };
    expect(stored.view.sheets[id].scroll.vertical).toBe(42);
  });

  it.each([
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
    [
      'visibilitychange to hidden',
      () => {
        jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      },
    ],
  ])('a pending write is flushed on %s', async (_name, hide) => {
    const stores = await freshStores();
    stores.addSheet('number');
    expect(localStorage.getItem(KEY)).toBeNull();

    hide();
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('visibilitychange to visible does not write', async () => {
    const stores = await freshStores();
    stores.addSheet('number');
    jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('unsaved flag', () => {
  it('is set by a document change after a load or save, not by the load or a view change', async () => {
    const stores = await freshStores();
    const view = () => stores.useViewStateStore.getState();

    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    expect(view().isUnsaved).toBe(false);

    view().setFocusedBlock('sheetA0000000000000001', { type: 'integer', bits: 8, index: 1 });
    stores.setActiveSheet('sheetB0000000000000002');
    expect(view().isUnsaved).toBe(false);

    stores.useDocumentStore.getState().setNumberValue('sheetA0000000000000001', 1n);
    expect(view().isUnsaved).toBe(true);

    stores.markSaved(FILE);
    expect(view().isUnsaved).toBe(false);
    stores.renameSheet('sheetB0000000000000002', 'Renamed');
    expect(view().isUnsaved).toBe(true);
  });

  it('a calculator sheet’s pan and zoom and a tab switch leave it clear; a real change after them sets it; the save has the latest view', async () => {
    const stores = await freshStores();
    const view = () => stores.useViewStateStore.getState();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    const calc = stores.addSheet('calculator');
    stores.markSaved(FILE);
    expect(view().isUnsaved).toBe(false);

    const doc = () => stores.useDocumentStore.getState();
    doc().setViewport(calc, 1, { x: -120, y: 45 });
    doc().setViewport(calc, 1.75, { x: -120, y: 45 });
    stores.setActiveSheet('sheetA0000000000000001');
    stores.setActiveSheet(calc);
    jest.advanceTimersByTime(1000);
    expect(view().isUnsaved).toBe(false);
    // Save is offered for the view, without the star
    expect(stores.useViewChangesStore.getState().viewChanged).toBe(true);

    stores.renameSheet(calc, 'Wires');
    expect(view().isUnsaved).toBe(true);

    // What Save serializes (use-main-toolbar-handler.ts) is the document: its latest view
    const saved = JSON.parse(serializeDocument(doc().getDocument())) as {
      sheets: { id: string; zoom?: number; pan?: { x: number; y: number } }[];
    };
    const sheet = saved.sheets.find(s => s.id === calc);
    expect(sheet?.zoom).toBe(1.75);
    expect(sheet?.pan).toEqual({ x: -120, y: 45 });

    stores.markSaved(FILE);
    expect(view().isUnsaved).toBe(false);
    expect(stores.useViewChangesStore.getState().viewChanged).toBe(false);
  });

  it('an edit that changes nothing does not set it', async () => {
    const stores = await freshStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    stores.renameSheet('sheetA0000000000000001', 'Number A');
    stores.useDocumentStore
      .getState()
      .setNumberValue('sheetA0000000000000001', 0x1122334455667788n);
    expect(stores.useViewStateStore.getState().isUnsaved).toBe(false);
  });
});

describe('VS Code sync', () => {
  it('sends the document when a change is done, and once for a gesture, at its end', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });

    const release = stores.holdHistory();
    stores.renameSheet('sheetA0000000000000001', 'One');
    // A pause in the gesture doesn't end it
    jest.advanceTimersByTime(2000);
    stores.renameSheet('sheetA0000000000000001', 'Two');
    jest.advanceTimersByTime(2000);
    expect(vscode.postMessage).not.toHaveBeenCalled();

    release();
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith({
      type: 'documentChanged',
      text: serializeDocument(stores.useDocumentStore.getState().getDocument()),
      revision: 1,
    });
  });

  it('a view change is not sent', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });

    stores.setActiveSheet('sheetB0000000000000002');
    stores.useViewStateStore.getState().setVerticalScroll('sheetB0000000000000002', 10);
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
    // The view state is still written (to the webview state)
    expect(vscode.setState).toHaveBeenCalled();
  });

  it('a calculator sheet’s pan and zoom aren’t sent; the next real change sends them along', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });
    const calc = stores.addSheet('calculator');
    jest.advanceTimersByTime(1000);
    vscode.postMessage.mockClear();

    const doc = () => stores.useDocumentStore.getState();
    doc().setViewport(calc, 2, { x: 30, y: -10 });
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();

    stores.renameSheet(calc, 'Wires');
    jest.advanceTimersByTime(300);
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((vscode.postMessage.mock.calls[0][0] as { text: string }).text) as {
      sheets: { id: string; zoom?: number; pan?: { x: number; y: number } }[];
    };
    const sheet = sent.sheets.find(s => s.id === calc);
    expect(sheet?.zoom).toBe(2);
    expect(sheet?.pan).toEqual({ x: 30, y: -10 });
  });

  it('a load is not sent back, and a pending update is dropped', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });

    // A pending edit, then a load from the extension
    stores.renameSheet('sheetA0000000000000001', 'Pending');
    stores.openDocument(
      parseFixture('1.5.4/document.words.bineye'),
      { name: 'Example.words.bineye' },
      {
        keepViewState: true,
      }
    );
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });

  it('an edit right after a load is sent: there is no settle time', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), {
      name: 'Example.words.bineye',
    });

    stores.useDocumentStore.getState().setNumberValue('sheetB0000000000000002', 7n);
    jest.advanceTimersByTime(300);
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith({
      type: 'documentChanged',
      text: serializeDocument(stores.useDocumentStore.getState().getDocument()),
      revision: 1,
    });
  });

  it('the unsaved flag stays as the load set it', async () => {
    installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    stores.renameSheet('sheetA0000000000000001', 'Edited');
    expect(stores.useViewStateStore.getState().isUnsaved).toBe(false);
  });

  it('two changes one after the other are two texts, and a change back is none', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    stores.renameSheet('sheetA0000000000000001', 'One');
    jest.advanceTimersByTime(0);
    stores.renameSheet('sheetA0000000000000001', 'Two');
    jest.advanceTimersByTime(0);
    expect(vscode.postMessage).toHaveBeenCalledTimes(2);
    // No list of its own: the undo is the text document's
    expect(stores.useHistoryStore.getState().undo).toBeUndefined();

    const release = stores.holdHistory();
    stores.renameSheet('sheetA0000000000000001', 'Three');
    stores.renameSheet('sheetA0000000000000001', 'Two');
    release();
    expect(vscode.postMessage).toHaveBeenCalledTimes(2);
  });

  it('what a gesture has made so far is sent when the page is hidden', async () => {
    const vscode = installVsCode();
    const stores = await freshVscodeStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'), FILE);
    stores.holdHistory();
    stores.renameSheet('sheetA0000000000000001', 'Half');
    window.dispatchEvent(new Event('pagehide'));
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
  });

  it('nothing is sent before the first load from VS Code', async () => {
    const vscode = installVsCode();
    const stores = await freshStores();
    stores.openDocument(parseFixture('1.5.4/document.words.bineye'));
    stores.renameSheet('sheetA0000000000000001', 'Edited');
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });
});
