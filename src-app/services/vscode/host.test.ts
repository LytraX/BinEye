/**
 * The app's VS Code listener (host.ts) with a fake `acquireVsCodeApi`, installed before fresh
 * modules load: `ready` on start, every `loadDocument` replaces the document and keeps the view
 * state without sending anything back, edits carry the last revision, and a protocol mismatch or
 * an unreadable text is shown and changes nothing.
 */
import { readFixture } from '@shared/format/test-utils';
import { serializeDocument } from '@shared/format/words';
import { parseFixture } from '@/words/stores/format-test-utils';
import { VSCODE_PROTOCOL_VERSION } from '@shared/tools/words/vscode/protocol';

interface Modules {
  host: typeof import('./host');
  stores: typeof import('@/words/stores');
  sheetFit: (typeof import('@/words/stores/sheet-fit'))['sheetFit'];
}

async function freshModules(): Promise<Modules> {
  let modules: Modules | undefined;
  await jest.isolateModulesAsync(async () => {
    await import('@i18n');
    modules = {
      host: await import('./host'),
      stores: await import('@/words/stores'),
      sheetFit: (await import('@/words/stores/sheet-fit')).sheetFit,
    };
  });
  if (!modules) throw new Error('modules did not load');
  return modules;
}

function installVsCode(state: Record<string, string> = {}) {
  const postMessage = jest.fn();
  let current = { ...state };
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage,
    getState: () => current,
    setState: (next: Record<string, string>) => {
      current = next;
    },
  });
  return { postMessage, state: () => current };
}

const DOCUMENT_154 = () => readFixture('1.5.4/document.words.bineye');

function loadMessage(text: string, revision: number, fileName = 'Example.words.bineye') {
  return { type: 'loadDocument', text, fileName, isUntitled: false, revision };
}

/** What the extension posts arrives as a window message event */
function fromExtension(data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { data }));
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

describe('VS Code host', () => {
  it('shows an example whole as it opens, and leaves the view alone after that', async () => {
    installVsCode();
    const { host, sheetFit } = await freshModules();
    const document = parseFixture('feature-calculator/document.words.bineye');
    const sheets = document.sheets.filter(sheet => sheet.type === 'calculator');
    const text = serializeDocument({ ...document, sheets });
    host.handleExtensionMessage({ ...loadMessage(text, 1), example: true });
    expect(sheetFit.pending).toBe(true);
    host.handleExtensionMessage(loadMessage(text, 2));
    expect(sheetFit.pending).toBe(false);
  });

  it('says ready with the protocol on start, once', async () => {
    const vscode = installVsCode();
    const { host } = await freshModules();
    host.startVscodeHost();
    host.startVscodeHost();
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith({
      type: 'ready',
      protocol: VSCODE_PROTOCOL_VERSION,
      role: 'editor',
    });
  });

  it('lets Ctrl+S on to VS Code from a field that keeps its keys', async () => {
    installVsCode();
    const { host } = await freshModules();
    const field = document.body.appendChild(document.createElement('textarea'));
    field.addEventListener('keydown', e => e.stopPropagation());
    const heard = jest.fn();
    window.addEventListener('keydown', heard);
    host.startVscodeHost();
    const save = { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true };
    field.dispatchEvent(new KeyboardEvent('keydown', save));
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', heard);
    field.remove();
  });

  it('BitsMixer’s editor is ready from the start, and says nothing of Words’ protocol', async () => {
    const vscode = installVsCode();
    const tag = document.createElement('meta');
    tag.name = 'bineye-tool';
    tag.content = 'bitsmixer';
    document.head.append(tag);
    try {
      const { host } = await freshModules();
      host.startVscodeHost();
      expect(host.useVscodeHostStore.getState()).toEqual({ status: 'ready', tool: 'bitsmixer' });
      expect(vscode.postMessage).not.toHaveBeenCalled();
    } finally {
      tag.remove();
    }
  });

  it('every loadDocument replaces the document, keeps the view state and sends nothing back', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    vscode.postMessage.mockClear();

    fromExtension(loadMessage(DOCUMENT_154(), 1));
    expect(host.useVscodeHostStore.getState()).toEqual({
      status: 'ready',
      tool: 'words',
    });
    expect(stores.useDocumentStore.getState().sheetOrder).toEqual([
      'sheetA0000000000000001',
      'sheetB0000000000000002',
    ]);

    // View state set by the user
    stores.setActiveSheet('sheetB0000000000000002');
    const view = stores.useViewStateStore.getState();
    view.setVerticalScroll('sheetB0000000000000002', 64);
    view.setFocusedBlock('sheetB0000000000000002', { type: 'integer', bits: 8, index: 2 });

    // The text changes outside the webview (undo, another editor): a sheet renamed
    const changed = JSON.parse(DOCUMENT_154()) as { sheets: { displayName: string }[] };
    changed.sheets[1].displayName = 'Renamed';
    fromExtension(loadMessage(JSON.stringify(changed, null, 2), 2));

    const state = stores.useViewStateStore.getState();
    expect(stores.useDocumentStore.getState().sheets.sheetB0000000000000002.displayName).toBe(
      'Renamed'
    );
    expect(state.activeSheetId).toBe('sheetB0000000000000002');
    expect(state.sheets.sheetB0000000000000002).toEqual({
      focusedBlock: { type: 'integer', bits: 8, index: 2 },
      scroll: { blocks: {}, vertical: 64 },
      flags: [],
    });
    expect(state.file).toEqual({ name: 'Example.words.bineye' });
    expect(state.isUnsaved).toBe(false);

    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });

  it('an edit is sent when its step closes, with the revision of the last load', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    vscode.postMessage.mockClear();

    fromExtension(loadMessage(DOCUMENT_154(), 7));
    const release = stores.holdHistory();
    stores.renameSheet('sheetA0000000000000001', 'Edited');
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
    release();

    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith({
      type: 'documentChanged',
      text: serializeDocument(stores.useDocumentStore.getState().getDocument()),
      revision: 7,
    });
    expect(stores.useViewStateStore.getState().isUnsaved).toBe(false);
  });

  it('a load during a gesture drops what it made so far (the text changed underneath)', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    vscode.postMessage.mockClear();
    const name = () => stores.useDocumentStore.getState().sheets.sheetA0000000000000001.displayName;

    fromExtension(loadMessage(DOCUMENT_154(), 1));
    const release = stores.holdHistory();
    stores.renameSheet('sheetA0000000000000001', 'Pending');
    fromExtension(loadMessage(DOCUMENT_154(), 2));
    expect(name()).toBe('Number A');
    release();
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
    expect(name()).toBe('Number A');

    // What the gesture goes on to do is an edit of the text that was loaded
    const goesOn = stores.holdHistory();
    fromExtension(loadMessage(DOCUMENT_154(), 3));
    stores.renameSheet('sheetA0000000000000001', 'After');
    goesOn();
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith(expect.objectContaining({ revision: 3 }));
  });

  it('a calculator loaded again keeps the pan and zoom on the screen; the first load takes the file’s', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    vscode.postMessage.mockClear();
    const fixture = readFixture('export/calculator-all-kinds.words.bineye');
    const calc = (JSON.parse(fixture) as { sheets: { id: string; type: string }[] }).sheets.find(
      sheet => sheet.type === 'calculator'
    ) as { id: string };
    const text = (zoom: number, x: number, title: string) => {
      const document = JSON.parse(fixture) as { sheets: Record<string, unknown>[] };
      const sheet = document.sheets.find(({ id }) => id === calc.id) as Record<string, unknown>;
      Object.assign(sheet, { zoom, pan: { x, y: 0 }, displayName: title });
      return JSON.stringify(document);
    };
    const shown = () => {
      const sheet = stores.useDocumentStore.getState().sheets[calc.id];
      return sheet?.type === 'calculator' && [sheet.displayName, sheet.zoom, sheet.pan.x];
    };

    fromExtension(loadMessage(text(0.5, 10, 'First'), 1));
    expect(shown()).toEqual(['First', 0.5, 10]);
    stores.setActiveSheet(calc.id);
    stores.useDocumentStore.getState().setViewport(calc.id, 2, { x: 77, y: 0 });
    const order = () => stores.useCalculatorStore.getState().nodeZIndexStack;
    stores.useCalculatorStore.getState().bringNodeToFront(order()[0]);
    const raised = order();

    // An undo in VS Code, or a step of the other editor of a split: each with a view of its own
    fromExtension(loadMessage(text(1, -300, 'Second'), 2));
    expect(shown()).toEqual(['Second', 2, 77]);
    expect(stores.useViewStateStore.getState().activeSheetId).toBe(calc.id);
    expect(order()).toEqual(raised);

    // A text without the sheet, and one with it again
    const without = JSON.parse(text(1, -300, 'Gone')) as { sheets: { id: string }[] };
    without.sheets = without.sheets.filter(({ id }) => id !== calc.id);
    fromExtension(loadMessage(JSON.stringify(without), 3));
    expect(shown()).toBe(false);
    fromExtension(loadMessage(text(1, -300, 'Back'), 4));
    expect(shown()).toEqual(['Back', 2, 77]);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });

  it('a load keeps a scroll that still waits, and closes the menu of a node that is gone', async () => {
    installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    const fixture = readFixture('export/calculator-all-kinds.words.bineye');
    fromExtension(loadMessage(fixture, 1));
    const { sheets } = stores.useDocumentStore.getState();
    const calc = Object.values(sheets).find(sheet => sheet.type === 'calculator');
    const number = Object.values(sheets).find(sheet => sheet.type === 'number');
    if (calc?.type !== 'calculator' || !number) throw new Error('not in the fixture');
    stores.setActiveSheet(calc.id);
    const [gone] = calc.nodes;
    stores.useCalculatorStore
      .getState()
      .showMoreMenu(document.createElement('button'), gone as never);
    const unregister = stores.onBeforeSessionFlush(() =>
      stores.useViewStateStore.getState().setVerticalScroll(number.id, 96)
    );

    const text = JSON.parse(fixture) as { sheets: { id: string; nodes: { id: string }[] }[] };
    for (const sheet of text.sheets)
      if (sheet.id === calc.id) sheet.nodes = sheet.nodes.filter(node => node.id !== gone.id);
    fromExtension(loadMessage(JSON.stringify(text), 2));
    unregister();
    expect(stores.useCalculatorStore.getState().moreMenu.node).toBeNull();
    expect(stores.useViewStateStore.getState().sheets[number.id].scroll.vertical).toBe(96);
  });

  it('an empty text is a new document', async () => {
    installVsCode();
    const { host, stores } = await freshModules();
    host.applyLoadDocument(loadMessage('', 1, 'Untitled-1.words.bineye') as never);
    const { sheets, sheetOrder } = stores.useDocumentStore.getState();
    expect(sheetOrder).toHaveLength(1);
    expect(sheets[sheetOrder[0]]).toMatchObject({ type: 'number', displayName: 'Number A' });
  });

  it('a text that cannot be read is shown as an error and changes nothing', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    fromExtension(loadMessage(DOCUMENT_154(), 1));
    const document = stores.useDocumentStore.getState().getDocument();
    vscode.postMessage.mockClear();

    fromExtension(loadMessage('{ "tool": "words", ', 2));
    const state = host.useVscodeHostStore.getState();
    expect(state.status).toBe('error');
    expect(state.status === 'error' && state.message).toContain('Invalid JSON');
    expect(stores.useDocumentStore.getState().getDocument()).toEqual(document);

    // A readable text again: back to the document
    fromExtension(loadMessage(DOCUMENT_154(), 3));
    expect(host.useVscodeHostStore.getState()).toEqual({
      status: 'ready',
      tool: 'words',
    });
    jest.advanceTimersByTime(1000);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });

  it('a protocol mismatch is shown, and nothing from the extension is applied after it', async () => {
    const vscode = installVsCode();
    const { host, stores } = await freshModules();
    host.startVscodeHost();
    vscode.postMessage.mockClear();

    fromExtension({ type: 'protocolMismatch', protocol: 99 });
    const state = host.useVscodeHostStore.getState();
    expect(state.status).toBe('error');
    expect(state.status === 'error' && state.message).toContain('extension protocol 99');

    fromExtension(loadMessage(DOCUMENT_154(), 1));
    expect(stores.useDocumentStore.getState().sheetOrder).toEqual([]);
    expect(vscode.postMessage).not.toHaveBeenCalled();
  });

  it('a 1.x extension (loadSession) is a protocol mismatch', async () => {
    installVsCode();
    const { host } = await freshModules();
    host.startVscodeHost();
    fromExtension({ type: 'loadSession', data: {}, filePath: 'C:\\x.words.bineye' });
    const state = host.useVscodeHostStore.getState();
    expect(state.status === 'error' && state.message).toContain('extension protocol 0');
  });

  it('other messages are ignored', async () => {
    installVsCode();
    const { host } = await freshModules();
    host.startVscodeHost();
    fromExtension({ type: 'somethingElse' });
    fromExtension('text');
    expect(host.useVscodeHostStore.getState()).toEqual({ status: 'waiting' });
  });
});
