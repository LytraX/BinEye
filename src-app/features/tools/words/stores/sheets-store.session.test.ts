/**
 * Golden tests: the session in localStorage, and the view state in VS Code's webview state
 * (docs/en/architecture/formats/SESSION_V2.md, VSCODE_VIEW.md). 2.0 reads and writes session v2 under
 * `bineye.session`, and reads the legacy `bits-sheets-storage` (1.5.4 and feature/calculator) once,
 * without ever writing it. Each test rehydrates fresh stores from an isolated module registry, the
 * way the app does at startup. Fixtures: src-shared/typescript/format/__fixtures__/README.md.
 */
import { expectedVscodeView154, readFixture, readFixtureJson } from '@shared/format/test-utils';
import { defaultSheetView } from '@shared/format/session';
import {
  calculatorState,
  documentSheet,
  parseFixture,
  sessionSheet,
  sheetsState,
} from './format-test-utils';

const KEY = 'bineye.session';
const LEGACY_KEY = 'bits-sheets-storage';
const UNREADABLE = /^bineye\.session\.unreadable\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

interface Modules {
  stores: typeof import('./index');
  sessionStorage: typeof import('./session-storage');
  host: typeof import('@services/vscode/host');
}

/** New store modules; the session is restored from storage when they load */
async function freshStores(): Promise<Modules> {
  let modules: Modules | undefined;
  await jest.isolateModulesAsync(async () => {
    modules = {
      stores: await import('./index'),
      sessionStorage: await import('./session-storage'),
      host: await import('@services/vscode/host'),
    };
  });
  if (!modules) throw new Error('stores did not load');
  return modules;
}

type VsCodeState = Record<string, string | undefined>;

/** A fake VS Code webview API; must be installed before freshStores() */
function installVsCode(initial: VsCodeState) {
  let state: VsCodeState = { ...initial };
  const postMessage = jest.fn();
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage,
    getState: () => state,
    setState: (next: VsCodeState) => {
      state = next;
    },
  });
  return { postMessage, state: () => state };
}

/** The stored session, parsed */
function storedSession(value: string | null | undefined): Record<string, unknown> {
  if (typeof value !== 'string') throw new Error('no stored session');
  return JSON.parse(value) as Record<string, unknown>;
}

function unreadableKeys(keys: string[]): string[] {
  return keys.filter(key => key.startsWith(`${KEY}.unreadable.`));
}

const LEGACY_154 = () => readFixture('1.5.4/localStorage.bits-sheets-storage.txt');
const LEGACY_120 = () => readFixture('1.2.0/localStorage.bits-sheets-storage.txt');
const LEGACY_CALCULATOR = () =>
  readFixture('feature-calculator/localStorage.bits-sheets-storage.txt');
const V2_154 = 'session-v2/1.5.4/localStorage.session.json';
const VIEW_KEY = 'bineye.vscode.view';

/** A loadDocument from the extension */
function load(text: string, fileName = 'Example.words.bineye') {
  return { type: 'loadDocument' as const, text, fileName, isUntitled: false, revision: 1 };
}
const V2_CALCULATOR = 'session-v2/feature-calculator/localStorage.session.json';

const DEFS_32 = [
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];

const SESSION_154 = {
  sheets: [
    {
      type: 'number',
      id: 'sheetA0000000000000001',
      displayName: 'Number A',
      int: 0x1122334455667788n,
      intResolution: 64,
      signMap: { '0:64': true, '1:8': true },
      numberDefinitions: [
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: false },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
      converters: ['A2', 'A16'],
      focusedBlock: ['integer', 32, 1],
      scrollMap: { blocks: { 'integer:8': 40 }, vertical: 120 },
      flagOptions: ['scroll-lock-horizontal'],
    },
    {
      type: 'number',
      id: 'sheetB0000000000000002',
      displayName: 'Number B',
      int: 0xdeadbeefn,
      intResolution: 32,
      signMap: {},
      numberDefinitions: DEFS_32,
      converters: undefined,
      focusedBlock: ['integer', 64, 0],
      scrollMap: { blocks: {}, vertical: null },
      flagOptions: [],
    },
  ],
  activeSheetKey: 'sheetA0000000000000001',
  documentFile: { name: 'Example.words.bineye', path: 'C:\\Users\\me\\Example.words.bineye' },
  isUnsaved: true,
};

/** The sheets as loading a document fixture gives them (document fields only) */
async function loadedFromDocument(name: string) {
  localStorage.clear();
  const { stores } = await freshStores();
  stores.openDocument(parseFixture(name));
  const { sheets } = sheetsState(stores, documentSheet);
  localStorage.clear();
  return sheets;
}

// The session is written 250 ms after a change (persistence.ts): fake timers keep a test's
// pending write from landing in the next test; tests flush it (or advance the timers)
beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>).acquireVsCodeApi;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('session: 1.5.4 localStorage (legacy, read once)', () => {
  it('rehydrates sheets, active sheet, file, focus, scroll and flags', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_154());
    const { stores } = await freshStores();

    expect(sheetsState(stores, sessionSheet)).toEqual(SESSION_154);
    // The document store holds plain v2 data
    for (const sheet of Object.values(stores.useDocumentStore.getState().sheets)) {
      expect(sheet).toMatchObject({ type: 'number', int: expect.any(BigInt) as bigint });
    }
  });

  it('writes bineye.session right away; the legacy value stays byte-identical', async () => {
    const raw = LEGACY_154();
    localStorage.setItem(LEGACY_KEY, raw);
    await freshStores();

    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
    expect(Object.keys(localStorage).sort()).toEqual([KEY, LEGACY_KEY]);
    expect(storedSession(localStorage.getItem(KEY))).toEqual(readFixtureJson(V2_154));
  });

  it('does not initialize the domain stores (the sheet views do)', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_154());
    const { stores } = await freshStores();
    expect(stores.useBitsStore.getState().sheetId).toBe('');
    expect(stores.useCalculatorStore.getState().sheetId).toBe('');
  });

  it('re-saving writes the same session v2 and leaves the legacy value', async () => {
    const raw = LEGACY_154();
    localStorage.setItem(LEGACY_KEY, raw);
    const { sessionStorage } = await freshStores();
    sessionStorage.writeSession();

    expect(storedSession(localStorage.getItem(KEY))).toEqual(readFixtureJson(V2_154));
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('a flush runs the registered pending writes first, so they are in the written session', async () => {
    const { stores } = await freshStores();
    stores.addSheet('number');
    const sheetId = stores.useViewStateStore.getState().activeSheetId;
    if (!sheetId) throw new Error('no active sheet');
    // A pending scroll write, as the bits sheet's debounced writers hold one
    const unregister = stores.onBeforeSessionFlush(() =>
      stores.useViewStateStore.getState().setVerticalScroll(sheetId, 0.5)
    );
    void stores.flushSession();
    unregister();

    const stored = storedSession(localStorage.getItem(KEY)) as {
      view: { sheets: Record<string, { scroll: { vertical: number | null } }> };
    };
    expect(stored.view.sheets[sheetId].scroll.vertical).toBe(0.5);
  });

  it('edits are written to bineye.session, never to the legacy key', async () => {
    const raw = LEGACY_154();
    localStorage.setItem(LEGACY_KEY, raw);
    const { stores } = await freshStores();

    // A number sheet edit, as the word inputs make it
    stores.useBitsStore.getState().setSheet('sheetA0000000000000001');
    stores.useDocumentStore.getState().setNumberWord('sheetA0000000000000001', 64, 0, 5n);
    stores.addSheet('number');
    void stores.flushSession();

    const stored = storedSession(localStorage.getItem(KEY)) as {
      document: { sheets: { int?: string }[] };
    };
    expect(stored.document.sheets).toHaveLength(3);
    expect(stored.document.sheets[0].int).toBe('0x5');
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('save -> rehydrate in fresh stores gives the same session', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_154());
    const first = await freshStores();
    first.sessionStorage.writeSession();

    const second = await freshStores();
    expect(sheetsState(second.stores, sessionSheet)).toEqual(SESSION_154);
  });
});

// 1.1.x and 1.2.0 (before 2025-10-21) stored their sheets without a documentFile, and 2.0.0 wrote
// such a session back with `file: null`; a document with sheets always has a file, so a restored
// one gets the untitled name, unsaved (the repair is in readSession, not the frozen reader).
describe('session: 1.2.0 localStorage (legacy, no documentFile)', () => {
  const UNTITLED = { name: 'Untitled.words.bineye' };
  const DEFS_64 = [
    { type: 'integer', bits: 64, visible: true },
    { type: 'integer', bits: 32, visible: true },
    { type: 'integer', bits: 16, visible: true },
    { type: 'integer', bits: 8, visible: true },
    { type: 'color32', bits: 32, visible: true },
  ];
  /** The two sheets as the 1.2.0 store wrote them, rows rebuilt by the document upgrade; only
   * `file` and `isUnsaved` are repaired */
  const SHEETS_120 = [
    {
      type: 'number',
      id: 'QUgtDPAMGVBnHUIOkxCl3',
      displayName: 'Number A',
      int: 0n,
      intResolution: 64,
      signMap: {},
      numberDefinitions: DEFS_64,
      converters: ['A2', 'A8', 'A16'],
      focusedBlock: ['integer', 64, 0],
      scrollMap: { blocks: {}, vertical: null },
      flagOptions: [],
    },
    {
      type: 'number',
      id: 'lo2fkzHET04R98FH_JUTw',
      displayName: 'Number B',
      int: 0n,
      intResolution: 64,
      signMap: {},
      numberDefinitions: DEFS_64,
      converters: ['A2', 'A8', 'A16'],
      focusedBlock: ['integer', 64, 0],
      scrollMap: {
        blocks: {
          'integer:64': null,
          'integer:32': null,
          'integer:16': null,
          'integer:8': null,
          'color32:32': null,
        },
        vertical: 0,
      },
      flagOptions: [],
    },
  ];

  it('rehydrates both sheets and repairs the file: untitled, unsaved', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_120());
    const { stores } = await freshStores();

    const state = sheetsState(stores, sessionSheet);
    expect(state.sheets).toEqual(SHEETS_120);
    expect(state.activeSheetKey).toBe('lo2fkzHET04R98FH_JUTw');
    expect(state.documentFile).toEqual(UNTITLED);
    expect(state.isUnsaved).toBe(true);
  });

  it('the session migrated to bineye.session holds the repaired file; the legacy value stays', async () => {
    const raw = LEGACY_120();
    localStorage.setItem(LEGACY_KEY, raw);
    await freshStores();

    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
    expect(storedSession(localStorage.getItem(KEY))).toMatchObject({
      view: { file: UNTITLED, isUnsaved: true },
    });

    // And a re-save keeps it
    const { stores } = await freshStores();
    expect(sheetsState(stores, sessionSheet).documentFile).toEqual(UNTITLED);
  });

  it('the repaired session keeps working: add a sheet, save, rehydrate', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_120());
    const { stores } = await freshStores();

    stores.addSheet('number');
    void stores.flushSession();
    const stored = storedSession(localStorage.getItem(KEY)) as {
      view: { file: { name: string } | null };
    };
    expect(stored.view.file).toEqual(UNTITLED);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(LEGACY_120());

    const second = await freshStores();
    expect(second.stores.useDocumentStore.getState().sheetOrder).toHaveLength(3);
    expect(sheetsState(second.stores, sessionSheet).documentFile).toEqual(UNTITLED);
  });

  it('VS Code: the repair does not run (its view state has no session file)', async () => {
    installVsCode({ [LEGACY_KEY]: LEGACY_120() });
    const { stores } = await freshStores();

    expect(stores.useViewStateStore.getState().file).toBeNull();
    expect(stores.useViewStateStore.getState().isUnsaved).toBe(false);
  });
});

describe('session: bineye.session', () => {
  it('when both keys are present, bineye.session is read and the legacy key ignored', async () => {
    const raw = LEGACY_154();
    const v2 = readFixtureJson<{
      document: { sheets: { displayName: string }[] };
      view: { activeSheetId: string };
    }>(V2_154);
    v2.document.sheets[0].displayName = 'From the new key';
    v2.view.activeSheetId = 'sheetB0000000000000002';
    const value = JSON.stringify(v2);
    localStorage.setItem(LEGACY_KEY, raw);
    localStorage.setItem(KEY, value);

    const { stores } = await freshStores();

    expect(sheetsState(stores, sessionSheet)).toEqual({
      ...SESSION_154,
      sheets: [
        { ...SESSION_154.sheets[0], displayName: 'From the new key' },
        SESSION_154.sheets[1],
      ],
      activeSheetKey: 'sheetB0000000000000002',
    });
    // Reading doesn't write
    expect(localStorage.getItem(KEY)).toBe(value);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('number sheets without view state get the defaults', async () => {
    const v2 = readFixtureJson<{ view: { sheets: object } }>(V2_154);
    v2.view.sheets = {};
    localStorage.setItem(KEY, JSON.stringify(v2));

    const { stores } = await freshStores();
    for (const sheet of sheetsState(stores, sessionSheet).sheets) {
      expect(sheet).toMatchObject({
        focusedBlock: [null, null, null],
        scrollMap: { blocks: {}, vertical: null },
        flagOptions: [],
      });
    }
  });

  it('no stored session: starts empty and writes nothing', async () => {
    const { stores, sessionStorage } = await freshStores();
    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.takeSessionRestoreNotice()).toBeNull();
  });

  it('sheets without a file (written by 2.0.0): restored with the untitled name; not written back', async () => {
    const v2 = readFixtureJson<{ view: { file: unknown; isUnsaved: boolean } }>(V2_154);
    v2.view.file = null;
    v2.view.isUnsaved = false;
    const value = JSON.stringify(v2);
    localStorage.setItem(KEY, value);

    const { stores } = await freshStores();
    const state = sheetsState(stores, sessionSheet);
    expect(state.sheets.length).toBe(2);
    expect(state.documentFile).toEqual({ name: 'Untitled.words.bineye' });
    expect(state.isUnsaved).toBe(true);
    // Restoring writes nothing; the next write stores the name
    expect(localStorage.getItem(KEY)).toBe(value);
  });

  it('an empty session without a file stays empty: no name, still the welcome', async () => {
    const v2 = readFixtureJson<{ document: { sheets: unknown[] }; view: unknown }>(V2_154);
    v2.document.sheets = [];
    v2.view = { activeSheetId: null, file: null, isUnsaved: false, sheets: {} };
    const value = JSON.stringify(v2);
    localStorage.setItem(KEY, value);

    const { stores } = await freshStores();
    const state = sheetsState(stores, sessionSheet);
    expect(state.sheets).toEqual([]);
    expect(state.documentFile).toBeUndefined();
    expect(state.isUnsaved).toBe(false);
    expect(localStorage.getItem(KEY)).toBe(value);
  });
});

describe('VS Code: the webview state keeps the view state only', () => {
  const VIEW_GOLDEN = expectedVscodeView154;
  const state154 = () => readFixtureJson<VsCodeState>('1.5.4/vscode-state.json');

  it('the 1.5.4 webview state gives its view part, once; the document is not taken from it', async () => {
    const vscode = installVsCode(state154());
    const { stores } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder).toEqual([]);
    expect(stores.useViewStateStore.getState().activeSheetId).toBe('sheetA0000000000000001');

    // bineye.vscode.view is written right away; the legacy property is unchanged; no session
    expect(storedSession(vscode.state()[VIEW_KEY])).toEqual(VIEW_GOLDEN());
    expect(vscode.state()[LEGACY_KEY]).toBe(state154()[LEGACY_KEY]);
    expect(vscode.state()).not.toHaveProperty(KEY);
    expect(localStorage.length).toBe(0);
  });

  it('the document the extension sends gets the restored view state of the sheets it has', async () => {
    installVsCode(state154());
    const { stores, host } = await freshStores();

    host.applyLoadDocument(load(readFixture('1.5.4/document.words.bineye')));
    jest.advanceTimersByTime(500);

    expect(sheetsState(stores, sessionSheet)).toEqual({
      ...SESSION_154,
      documentFile: { name: 'Example.words.bineye' },
      // The text document tracks unsaved changes in VS Code
      isUnsaved: false,
    });
  });

  it('a sheet the document does not have is dropped, a new one gets the default view state', async () => {
    installVsCode(state154());
    const { stores, host } = await freshStores();

    const document = readFixtureJson<{ sheets: { id: string; displayName: string }[] }>(
      '1.5.4/document.words.bineye'
    );
    document.sheets = [
      document.sheets[1],
      { ...document.sheets[0], id: 'sheetNew', displayName: 'New' },
    ];
    host.applyLoadDocument(load(JSON.stringify(document), 'Untitled-1.words.bineye'));
    jest.advanceTimersByTime(500);

    const { sheets, activeSheetKey, documentFile } = sheetsState(stores, sessionSheet);
    expect(sheets).toEqual([
      SESSION_154.sheets[1],
      {
        ...SESSION_154.sheets[0],
        id: 'sheetNew',
        displayName: 'New',
        focusedBlock: [null, null, null],
        scrollMap: { blocks: {}, vertical: null },
        flagOptions: [],
      },
    ]);
    expect(activeSheetKey).toBe('sheetB0000000000000002');
    expect(documentFile).toEqual({ name: 'Untitled-1.words.bineye' });
  });

  it('edits write the view state to setState(), never the document', async () => {
    const vscode = installVsCode(state154());
    const { stores, host } = await freshStores();
    host.applyLoadDocument(load(readFixture('1.5.4/document.words.bineye')));

    stores.renameSheet('sheetA0000000000000001', 'Renamed');
    stores.setActiveSheet('sheetB0000000000000002');
    stores.useViewStateStore.getState().setVerticalScroll('sheetB0000000000000002', 33);
    jest.advanceTimersByTime(250);

    const written = storedSession(vscode.state()[VIEW_KEY]) as {
      view: { activeSheetId: string; sheets: Record<string, { scroll: { vertical: number } }> };
    };
    expect(written.view.activeSheetId).toBe('sheetB0000000000000002');
    expect(written.view.sheets.sheetB0000000000000002.scroll.vertical).toBe(33);
    expect(JSON.stringify(vscode.state())).not.toContain('Renamed');
    expect(vscode.state()).not.toHaveProperty(KEY);
    expect(localStorage.length).toBe(0);
  });

  it('a second start reads bineye.vscode.view, not the legacy state', async () => {
    const vscode = installVsCode(state154());
    await freshStores();
    const view = vscode.state()[VIEW_KEY];

    installVsCode({ [VIEW_KEY]: view, [LEGACY_KEY]: 'not read' });
    const { stores } = await freshStores();
    expect(stores.useViewStateStore.getState().sheets).toEqual(VIEW_GOLDEN().view.sheets);
  });

  it('the unreleased bineye.session gives its view part once and is removed', async () => {
    const vscode = installVsCode({ [KEY]: readFixture(V2_154), [LEGACY_KEY]: 'not read' });
    const { stores } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder).toEqual([]);
    expect(storedSession(vscode.state()[VIEW_KEY])).toEqual(VIEW_GOLDEN());
    expect(vscode.state()).not.toHaveProperty(KEY);
    expect(vscode.state()[LEGACY_KEY]).toBe('not read');
  });

  it('an unreadable view value is kept, and the editor starts with the defaults', async () => {
    const vscode = installVsCode({ [VIEW_KEY]: 'not json' });
    const { stores, host } = await freshStores();

    const copies = Object.keys(vscode.state()).filter(k => k.startsWith(`${VIEW_KEY}.unreadable.`));
    expect(copies).toHaveLength(1);
    expect(vscode.state()[copies[0]]).toBe('not json');

    host.applyLoadDocument(load(readFixture('1.5.4/document.words.bineye')));
    expect(stores.useViewStateStore.getState().activeSheetId).toBe('sheetA0000000000000001');
    expect(stores.useViewStateStore.getState().sheets.sheetA0000000000000001).toEqual(
      defaultSheetView()
    );
  });
});

describe('session: feature/calculator (legacy, read once)', () => {
  async function rehydrated() {
    localStorage.setItem(LEGACY_KEY, LEGACY_CALCULATOR());
    return freshStores();
  }

  it('rehydrates the number sheet with its view state and the calculator sheet', async () => {
    const [, calculatorFromDocument] = await loadedFromDocument(
      'feature-calculator/document.words.bineye'
    );
    const { stores } = await rehydrated();
    const state = sheetsState(stores, sessionSheet);

    expect(state).toEqual({
      sheets: [
        {
          type: 'number',
          id: 'sheetN0000000000000001',
          displayName: 'Number A',
          int: 0x8000000000000001n,
          intResolution: 64,
          signMap: { '0:64': true },
          numberDefinitions: [
            { type: 'integer', bits: 64, visible: true },
            { type: 'integer', bits: 32, visible: true },
            { type: 'integer', bits: 16, visible: true },
            { type: 'integer', bits: 8, visible: false },
            { type: 'color32', bits: 32, visible: true },
          ],
          converters: ['A2', 'F'],
          focusedBlock: ['integer', 16, 2],
          scrollMap: { blocks: {}, vertical: 64 },
          flagOptions: ['scroll-lock-horizontal'],
        },
        // The calculator sheet goes through the document v1 -> v2 upgrade: as the document loads
        calculatorFromDocument,
      ],
      activeSheetKey: 'sheetC0000000000000002',
      documentFile: {
        name: 'Calculator.words.bineye',
        path: 'C:\\Users\\me\\Calculator.words.bineye',
      },
      isUnsaved: true,
    });

    // Plain v2 data: the value a bigint, the signs a record
    const calculator = stores.useDocumentStore.getState().sheets.sheetC0000000000000002;
    expect(calculator.type === 'calculator' && calculator.nodes).toHaveLength(22);
    const n8s = calculator.type === 'calculator' && calculator.nodes.find(n => n.id === 'n8s');
    expect(n8s).toMatchObject({ int: expect.any(BigInt) as bigint, signMap: expect.any(Object) });
  });

  it('holds the same document data as the document fixture saved from the same state', async () => {
    const fromDocument = await loadedFromDocument('feature-calculator/document.words.bineye');
    const session = await rehydrated();
    expect(sheetsState(session.stores, documentSheet).sheets).toEqual(fromDocument);
  });

  it('save -> rehydrate in fresh stores gives the same session, and the same stored value', async () => {
    const raw = LEGACY_CALCULATOR();
    const first = await rehydrated();
    const expected = sheetsState(first.stores, sessionSheet);
    first.sessionStorage.writeSession();
    expect(storedSession(localStorage.getItem(KEY))).toEqual(readFixtureJson(V2_CALCULATOR));
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);

    const second = await freshStores();
    expect(sheetsState(second.stores, sessionSheet)).toEqual(expected);
  });

  it('the calculator store gets the nodes when the sheet is activated', async () => {
    const [, calculatorFromDocument] = await loadedFromDocument(
      'feature-calculator/document.words.bineye'
    );
    const { stores } = await rehydrated();
    stores.setActiveSheet('sheetC0000000000000002');
    const calculator = calculatorState(stores);
    expect(calculator.nodes).toEqual((calculatorFromDocument as { nodes: unknown[] }).nodes);
    expect(calculator.bitsSheetReferences).toHaveProperty('sheetN0000000000000001');
  });

  it('VS Code: the view part of the state and the document file give the same sheets', async () => {
    const fromLocalStorage = sheetsState((await rehydrated()).stores, sessionSheet);
    localStorage.clear();

    installVsCode(readFixtureJson<VsCodeState>('feature-calculator/vscode-state.json'));
    const { stores, host } = await freshStores();
    host.applyLoadDocument(load(readFixture('feature-calculator/document.words.bineye')));

    const { sheets, activeSheetKey } = sheetsState(stores, sessionSheet);
    expect({ sheets, activeSheetKey }).toEqual({
      sheets: fromLocalStorage.sheets,
      activeSheetKey: fromLocalStorage.activeSheetKey,
    });
  });
});

describe('session: unreadable bineye.session', () => {
  const v2 = () => readFixtureJson<Record<string, unknown>>(V2_154);

  it.each([
    ['a value that is not JSON', () => 'not json'],
    ['another format', () => JSON.stringify({ ...v2(), format: 'other' })],
    [
      'an unreadable document inside',
      () => JSON.stringify({ ...v2(), document: { tool: 'words', version: 2, sheets: [{}] } }),
    ],
    ['a view that does not match the format', () => JSON.stringify({ ...v2(), view: {} })],
  ])(
    '%s: kept under the unreadable key, starts empty, and the next write leaves the copy',
    async (_name, value) => {
      const raw = value();
      localStorage.setItem(KEY, raw);
      localStorage.setItem(LEGACY_KEY, LEGACY_154());
      const { stores, sessionStorage } = await freshStores();

      expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
      const [copy, ...more] = unreadableKeys(Object.keys(localStorage));
      expect(more).toEqual([]);
      expect(copy).toMatch(UNREADABLE);
      expect(localStorage.getItem(copy)).toBe(raw);
      // The value itself is left until the next write; the legacy key isn't read instead
      expect(localStorage.getItem(KEY)).toBe(raw);
      expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');

      stores.addSheet('number');
      void stores.flushSession();
      expect(storedSession(localStorage.getItem(KEY))).toMatchObject({
        format: 'bineye.session',
        version: 2,
      });
      expect(localStorage.getItem(copy)).toBe(raw);
      expect(localStorage.getItem(LEGACY_KEY)).toBe(LEGACY_154());
    }
  );

  it('a newer version is handled as unreadable, with its own notice', async () => {
    const raw = JSON.stringify({ ...v2(), version: 3 });
    localStorage.setItem(KEY, raw);
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    const [copy] = unreadableKeys(Object.keys(localStorage));
    expect(localStorage.getItem(copy)).toBe(raw);
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('newerVersion');
  });

  it('restarting before anything is written does not copy the value again', async () => {
    localStorage.setItem(KEY, 'not json');
    await freshStores();
    const first = unreadableKeys(Object.keys(localStorage));
    const { sessionStorage } = await freshStores();

    expect(unreadableKeys(Object.keys(localStorage))).toEqual(first);
    expect(first).toHaveLength(1);
    // The user is told again
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');
  });

  it('VS Code: an unreadable bineye.session (unreleased) is left as it is', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode({ [KEY]: 'not json' });
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(Object.keys(vscode.state())).toEqual([KEY]);
    // Only view state is lost: no notice
    expect(sessionStorage.takeSessionRestoreNotice()).toBeNull();
    expect(localStorage.length).toBe(0);

    stores.addSheet('number');
    void stores.flushSession();
    expect(storedSession(vscode.state()[VIEW_KEY])).toMatchObject({ format: VIEW_KEY });
    expect(vscode.state()[KEY]).toBe('not json');
  });
});

describe('session: unreadable legacy value', () => {
  it.each([
    ['a value that is not JSON', () => 'not json'],
    [
      // 1.5.4 meets this branch's "calculatorsheet" the same way
      'an unknown superjson type name',
      () => LEGACY_154().replace(/"bitssheet"/g, '"futuresheet"'),
    ],
  ])('%s: starts empty, nothing is copied, the legacy value is unchanged', async (_name, value) => {
    const raw = value();
    localStorage.setItem(LEGACY_KEY, raw);
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(Object.keys(localStorage)).toEqual([LEGACY_KEY]);
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');

    stores.addSheet('number');
    void stores.flushSession();
    expect(storedSession(localStorage.getItem(KEY))).toMatchObject({ format: 'bineye.session' });
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('VS Code: the same, in the webview state, without a notice', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode({ [LEGACY_KEY]: 'not json' });
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(Object.keys(vscode.state())).toEqual([LEGACY_KEY]);
    expect(sessionStorage.takeSessionRestoreNotice()).toBeNull();

    stores.addSheet('number');
    void stores.flushSession();
    expect(vscode.state()[LEGACY_KEY]).toBe('not json');
    expect(storedSession(vscode.state()[VIEW_KEY])).toMatchObject({ format: VIEW_KEY });
    expect(vscode.state()).not.toHaveProperty(KEY);
  });
});

describe('session: start empty after a crash', () => {
  const CRASHED = 'bineye.session.crashed.2026-10-28T09:30:00.000Z';
  const EMPTY = {
    format: 'bineye.session',
    version: 2,
    document: { tool: 'words', version: 2, sheets: [] },
    view: { activeSheetId: null, file: null, isUnsaved: false, sheets: {} },
  };

  beforeEach(() => {
    jest.setSystemTime(new Date('2026-10-28T09:30:00.000Z'));
    // The page stopped with Words shown
    history.replaceState(null, '', '/tools/words');
  });
  afterEach(() => history.replaceState(null, '', '/'));

  it('keeps the stored session under a crashed key and stores an empty one', async () => {
    const raw = JSON.stringify(readFixtureJson(V2_154));
    localStorage.setItem(KEY, raw);
    const { stores } = await freshStores();
    expect(stores.useDocumentStore.getState().sheetOrder.length).toBe(2);

    void stores.startEmptyAfterCrash();

    expect(Object.keys(localStorage).sort()).toEqual([KEY, CRASHED]);
    expect(localStorage.getItem(CRASHED)).toBe(raw);
    expect(storedSession(localStorage.getItem(KEY))).toEqual(EMPTY);

    // The next start (the reload) is empty, and keeps the copy
    const next = await freshStores();
    expect(next.stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(next.sessionStorage.takeSessionRestoreNotice()).toBeNull();
    expect(localStorage.getItem(CRASHED)).toBe(raw);
  });

  it('a pending write, or the one when the page is hidden, does not store the state again', async () => {
    localStorage.setItem(KEY, JSON.stringify(readFixtureJson(V2_154)));
    const { stores } = await freshStores();
    stores.addSheet('number');

    void stores.startEmptyAfterCrash();
    jest.runAllTimers();
    // What `pagehide` runs (dispatching it would also reach the earlier tests' module instances)
    void stores.flushSession();

    expect(storedSession(localStorage.getItem(KEY))).toEqual(EMPTY);
  });

  it('a migrated legacy session is not migrated again; the legacy value stays', async () => {
    const legacy = LEGACY_154();
    localStorage.setItem(LEGACY_KEY, legacy);
    const { stores } = await freshStores();
    const migrated = localStorage.getItem(KEY);

    void stores.startEmptyAfterCrash();
    const next = await freshStores();

    expect(next.stores.useDocumentStore.getState().sheetOrder.length).toBe(0);
    expect(localStorage.getItem(CRASHED)).toBe(migrated);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(legacy);
  });

  it('without a stored session, nothing is copied', async () => {
    const { stores } = await freshStores();

    void stores.startEmptyAfterCrash();

    expect(Object.keys(localStorage)).toEqual([KEY]);
    expect(storedSession(localStorage.getItem(KEY))).toEqual(EMPTY);
  });
});
