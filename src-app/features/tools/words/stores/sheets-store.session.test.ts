/**
 * Golden tests: the session in localStorage and in VS Code's webview state
 * (docs/en/architecture/formats/SESSION_V2.md). 2.0 reads and writes session v2 under
 * `bineye.session`, and reads the legacy `bits-sheets-storage` (1.5.4 and feature/calculator) once,
 * without ever writing it. Each test rehydrates fresh stores from an isolated module registry, the
 * way the app does at startup. Fixtures: src-shared/typescript/format/__fixtures__/README.md.
 */
import { readFixture, readFixtureJson } from '@shared/format/test-utils';
import {
  documentSheet,
  parseFixture,
  plainNode,
  sessionSheet,
  sheetsState,
} from './format-test-utils';

const KEY = 'bineye.session';
const LEGACY_KEY = 'bits-sheets-storage';
const UNREADABLE = /^bineye\.session\.unreadable\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

interface Modules {
  stores: typeof import('./index');
  sessionStorage: typeof import('./session-storage');
  loadVscodeDocument: typeof import('@features/index-controller/load-vscode-document').loadVscodeDocument;
  BitsSheet: typeof import('@data-access/bitssheet').BitsSheet;
  CalculatorSheet: typeof import('@data-access/calculatorsheet').CalculatorSheet;
  BitInt: typeof import('@shared/data-access/bitint').BitInt;
  SignMap: typeof import('@shared/data-access/signmap').SignMap;
}

/** New store modules; the sheets store rehydrates from storage when it loads */
async function freshStores(): Promise<Modules> {
  let modules: Modules | undefined;
  await jest.isolateModulesAsync(async () => {
    modules = {
      stores: await import('./index'),
      sessionStorage: await import('./session-storage'),
      loadVscodeDocument: (await import('@features/index-controller/load-vscode-document'))
        .loadVscodeDocument,
      BitsSheet: (await import('@data-access/bitssheet')).BitsSheet,
      CalculatorSheet: (await import('@data-access/calculatorsheet')).CalculatorSheet,
      BitInt: (await import('@shared/data-access/bitint')).BitInt,
      SignMap: (await import('@shared/data-access/signmap')).SignMap,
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
const LEGACY_CALCULATOR = () =>
  readFixture('feature-calculator/localStorage.bits-sheets-storage.txt');
const V2_154 = 'session-v2/1.5.4/localStorage.session.json';
const V2_154_VSCODE = 'session-v2/1.5.4/vscode-state.session.json';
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
  stores.useSheetsStore.getState().loadWordsDocument(parseFixture(name));
  const { sheets } = sheetsState(stores.useSheetsStore, documentSheet);
  localStorage.clear();
  return sheets;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  delete (globalThis as Record<string, unknown>).acquireVsCodeApi;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('session: 1.5.4 localStorage (legacy, read once)', () => {
  it('rehydrates sheets, active sheet, file, focus, scroll and flags', async () => {
    localStorage.setItem(LEGACY_KEY, LEGACY_154());
    const { stores, BitsSheet } = await freshStores();

    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual(SESSION_154);
    for (const sheet of stores.useSheetsStore.getState().sheets.values()) {
      expect(sheet).toBeInstanceOf(BitsSheet);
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
    const { stores } = await freshStores();
    stores.useSheetsStore.getState().persistState();

    expect(storedSession(localStorage.getItem(KEY))).toEqual(readFixtureJson(V2_154));
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('edits are written to bineye.session, never to the legacy key', async () => {
    const raw = LEGACY_154();
    localStorage.setItem(LEGACY_KEY, raw);
    const { stores } = await freshStores();

    stores.useSheetsStore.getState().updateBitsSheet('sheetA0000000000000001', { int: 5n });
    stores.useSheetsStore.getState().addSheet('number');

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
    first.stores.useSheetsStore.getState().persistState();

    const second = await freshStores();
    expect(sheetsState(second.stores.useSheetsStore, sessionSheet)).toEqual(SESSION_154);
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

    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual({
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
    for (const sheet of sheetsState(stores.useSheetsStore, sessionSheet).sheets) {
      expect(sheet).toMatchObject({
        focusedBlock: [null, null, null],
        scrollMap: { blocks: {}, vertical: null },
        flagOptions: [],
      });
    }
  });

  it('no stored session: starts empty and writes nothing', async () => {
    const { stores, sessionStorage } = await freshStores();
    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.takeSessionRestoreNotice()).toBeNull();
  });
});

describe('session: 1.5.4 VS Code webview state', () => {
  it('rehydrates from getState() the same as from localStorage, without touching localStorage', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores } = await freshStores();

    // The same session, except that edits in VS Code never set isUnsaved
    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual({
      ...SESSION_154,
      isUnsaved: false,
    });
    expect(localStorage.length).toBe(0);

    // bineye.session is written into the state right away; the legacy property is unchanged
    const legacy = readFixtureJson<VsCodeState>('1.5.4/vscode-state.json')[LEGACY_KEY];
    expect(vscode.state()[LEGACY_KEY]).toBe(legacy);
    expect(storedSession(vscode.state()[KEY])).toEqual(readFixtureJson(V2_154_VSCODE));
  });

  it('writes the session to setState() and sends the document after 300 ms', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const legacy = vscode.state()[LEGACY_KEY];
    const { stores } = await freshStores();

    stores.useSheetsStore
      .getState()
      .updateSheet('sheetA0000000000000001', { displayName: 'Renamed' });

    const saved = storedSession(vscode.state()[KEY]) as {
      document: { sheets: { displayName: string }[] };
    };
    expect(saved.document.sheets[0].displayName).toBe('Renamed');
    expect(vscode.state()[LEGACY_KEY]).toBe(legacy);
    expect(localStorage.length).toBe(0);

    expect(vscode.postMessage).not.toHaveBeenCalled();
    jest.advanceTimersByTime(300);
    expect(vscode.postMessage).toHaveBeenCalledTimes(1);
    expect(vscode.postMessage).toHaveBeenCalledWith({
      type: 'updateDocument',
      data: stores.useSheetsStore.getState().getWordsDocument().toData(),
    });
    // In VS Code the document is the text document: edits don't set the session's unsaved flag
    expect(stores.useSheetsStore.getState().isUnsaved).toBe(false);
  });

  it('the document the extension sends after "ready" keeps the view state of the sheets it still has', async () => {
    jest.useFakeTimers();
    installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores, loadVscodeDocument } = await freshStores();

    // What the vscode-session-data handler does (use-index-controller-handler.ts)
    const loaded = loadVscodeDocument({
      data: readFixtureJson<Record<string, unknown>>('1.5.4/document.words.bineye'),
      filePath: 'C:\\Users\\me\\Example.words.bineye',
    });
    jest.advanceTimersByTime(500);

    expect(loaded).toEqual({ success: true });
    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual({
      ...SESSION_154,
      documentFile: { name: 'Example.words.bineye' },
      isUnsaved: true,
    });
  });

  it('a sheet the document does not have is dropped, a new one gets the default view state', async () => {
    jest.useFakeTimers();
    installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores, loadVscodeDocument } = await freshStores();

    const document = readFixtureJson<{ sheets: { id: string; displayName: string }[] }>(
      '1.5.4/document.words.bineye'
    );
    document.sheets = [
      document.sheets[1],
      { ...document.sheets[0], id: 'sheetNew', displayName: 'New' },
    ];
    loadVscodeDocument({ data: document, filePath: 'Untitled-1' });
    jest.advanceTimersByTime(500);

    const { sheets, activeSheetKey, documentFile } = sheetsState(
      stores.useSheetsStore,
      sessionSheet
    );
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
    expect(documentFile).toEqual({ name: 'Untitled-1' });
  });

  it('without a file path the document is untitled', async () => {
    jest.useFakeTimers();
    installVsCode({});
    const { stores, loadVscodeDocument } = await freshStores();
    loadVscodeDocument({
      data: readFixtureJson<Record<string, unknown>>('1.5.4/document.words.bineye'),
      filePath: '',
    });
    jest.advanceTimersByTime(500);
    expect(stores.useSheetsStore.getState().documentFile).toEqual({
      name: 'Untitled.words.bineye',
    });
  });

  it('VS Code reads bineye.session first, the same as localStorage', async () => {
    jest.useFakeTimers();
    const value = readFixture(V2_154);
    installVsCode({ [KEY]: value, [LEGACY_KEY]: 'not read' });
    const { stores } = await freshStores();
    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual(SESSION_154);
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
    const { stores, CalculatorSheet, BitInt, SignMap } = await rehydrated();
    const state = sheetsState(stores.useSheetsStore, sessionSheet);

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

    const calculator = stores.useSheetsStore.getState().sheets.get('sheetC0000000000000002');
    expect(calculator).toBeInstanceOf(CalculatorSheet);
    expect(calculator?.isCalculatorSheet() && calculator.nodes).toHaveLength(22);
    const n8s = calculator?.isCalculatorSheet() && calculator.nodes.find(n => n.id === 'n8s');
    expect(n8s && n8s.type === 'number' && n8s.data?.int).toBeInstanceOf(BitInt);
    expect(n8s && n8s.type === 'number' && n8s.data?.signMap).toBeInstanceOf(SignMap);
  });

  it('holds the same document data as the document fixture saved from the same state', async () => {
    const fromDocument = await loadedFromDocument('feature-calculator/document.words.bineye');
    const session = await rehydrated();
    expect(sheetsState(session.stores.useSheetsStore, documentSheet).sheets).toEqual(fromDocument);
  });

  it('save -> rehydrate in fresh stores gives the same session, and the same stored value', async () => {
    const raw = LEGACY_CALCULATOR();
    const first = await rehydrated();
    const expected = sheetsState(first.stores.useSheetsStore, sessionSheet);
    first.stores.useSheetsStore.getState().persistState();
    expect(storedSession(localStorage.getItem(KEY))).toEqual(readFixtureJson(V2_CALCULATOR));
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);

    const second = await freshStores();
    expect(sheetsState(second.stores.useSheetsStore, sessionSheet)).toEqual(expected);
  });

  it('the calculator store gets the nodes when the sheet is activated', async () => {
    const [, calculatorFromDocument] = await loadedFromDocument(
      'feature-calculator/document.words.bineye'
    );
    const { stores } = await rehydrated();
    stores.useSheetsStore.getState().setActiveSheet('sheetC0000000000000002');
    expect(stores.useCalculatorStore.getState().nodes.map(plainNode)).toEqual(
      (calculatorFromDocument as { nodes: unknown[] }).nodes
    );
    expect(
      stores.useCalculatorStore.getState().bitsSheetReferences.has('sheetN0000000000000001')
    ).toBe(true);
  });

  it('VS Code state rehydrates the same session', async () => {
    const fromLocalStorage = sheetsState((await rehydrated()).stores.useSheetsStore, sessionSheet);
    localStorage.clear();

    jest.useFakeTimers();
    installVsCode(readFixtureJson<VsCodeState>('feature-calculator/vscode-state.json'));
    const { stores } = await freshStores();
    // Edits in VS Code never set isUnsaved
    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual({
      ...fromLocalStorage,
      isUnsaved: false,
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

      expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
      const [copy, ...more] = unreadableKeys(Object.keys(localStorage));
      expect(more).toEqual([]);
      expect(copy).toMatch(UNREADABLE);
      expect(localStorage.getItem(copy)).toBe(raw);
      // The value itself is left until the next write; the legacy key isn't read instead
      expect(localStorage.getItem(KEY)).toBe(raw);
      expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');

      stores.useSheetsStore.getState().addSheet('number');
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

    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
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

  it('VS Code: the copy goes into the webview state', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode({ [KEY]: 'not json' });
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
    const [copy] = unreadableKeys(Object.keys(vscode.state()));
    expect(copy).toMatch(UNREADABLE);
    expect(vscode.state()[copy]).toBe('not json');
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');
    expect(localStorage.length).toBe(0);

    stores.useSheetsStore.getState().addSheet('number');
    expect(storedSession(vscode.state()[KEY])).toMatchObject({ format: 'bineye.session' });
    expect(vscode.state()[copy]).toBe('not json');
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

    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
    expect(Object.keys(localStorage)).toEqual([LEGACY_KEY]);
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');

    stores.useSheetsStore.getState().addSheet('number');
    expect(storedSession(localStorage.getItem(KEY))).toMatchObject({ format: 'bineye.session' });
    expect(localStorage.getItem(LEGACY_KEY)).toBe(raw);
  });

  it('VS Code: the same, in the webview state', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode({ [LEGACY_KEY]: 'not json' });
    const { stores, sessionStorage } = await freshStores();

    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
    expect(Object.keys(vscode.state())).toEqual([LEGACY_KEY]);
    expect(sessionStorage.takeSessionRestoreNotice()).toBe('unreadable');

    stores.useSheetsStore.getState().addSheet('number');
    expect(vscode.state()[LEGACY_KEY]).toBe('not json');
    expect(storedSession(vscode.state()[KEY])).toMatchObject({ format: 'bineye.session' });
  });
});
