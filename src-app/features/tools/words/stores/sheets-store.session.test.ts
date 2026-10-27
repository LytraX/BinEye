/**
 * Golden tests: the legacy v1 session (`bits-sheets-storage`, superjson through zustand persist)
 * in localStorage and in VS Code's webview state (docs/en/architecture/formats/). Each test
 * rehydrates fresh stores from an isolated module registry, the way the app does at startup.
 * Fixtures: src-shared/typescript/format/__fixtures__/README.md.
 */
import { readFixture, readFixtureJson } from '@shared/format/test-utils';
import {
  documentSheet,
  parseFixture,
  plainNode,
  sessionSheet,
  sheetsState,
} from './format-test-utils';

const KEY = 'bits-sheets-storage';

interface Modules {
  stores: typeof import('./index');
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

/** Every JSON-in-a-string level parsed, so sessions compare structurally */
function decode(value: unknown): unknown {
  if (typeof value === 'string' && /^[[{]/.test(value)) {
    try {
      return decode(JSON.parse(value));
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
  }
  return value;
}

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

/** The calculator fixture's nodes as written, with number values as bigint */
function calculatorFixtureNodes() {
  const file = readFixtureJson<{ sheets: { nodes?: Record<string, unknown>[] }[] }>(
    'feature-calculator/document.words.bineye'
  );
  return (file.sheets[1].nodes ?? []).map(node => {
    const data = node.data as { int: { value: string; resolution: number } } | undefined;
    return data
      ? { ...node, data: { ...data, int: { ...data.int, value: BigInt(data.int.value) } } }
      : node;
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  delete (globalThis as Record<string, unknown>).acquireVsCodeApi;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('session: 1.5.4 localStorage', () => {
  it('rehydrates sheets, active sheet, file, focus, scroll and flags', async () => {
    localStorage.setItem(KEY, readFixture('1.5.4/localStorage.bits-sheets-storage.txt'));
    const { stores, BitsSheet } = await freshStores();

    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual(SESSION_154);
    for (const sheet of stores.useSheetsStore.getState().sheets.values()) {
      expect(sheet).toBeInstanceOf(BitsSheet);
    }
  });

  it('leaves the stored value as it was until the next write', async () => {
    const raw = readFixture('1.5.4/localStorage.bits-sheets-storage.txt');
    localStorage.setItem(KEY, raw);
    await freshStores();
    expect(localStorage.getItem(KEY)).toBe(raw);
    expect(Object.keys(localStorage)).toEqual([KEY]);
  });

  it('does not initialize the domain stores (the sheet views do)', async () => {
    localStorage.setItem(KEY, readFixture('1.5.4/localStorage.bits-sheets-storage.txt'));
    const { stores } = await freshStores();
    expect(stores.useBitsStore.getState().sheetId).toBe('');
    expect(stores.useCalculatorStore.getState().sheetId).toBe('');
  });

  it('re-saving adds "type": "number" to each sheet and changes nothing else', async () => {
    const raw = readFixture('1.5.4/localStorage.bits-sheets-storage.txt');
    localStorage.setItem(KEY, raw);
    const { stores } = await freshStores();
    stores.useSheetsStore.getState().persistState();

    const before = decode(raw) as {
      json: { state: { sheets: [string, { json: object; meta: object }][] } };
    };
    const expected = {
      ...before,
      json: {
        ...before.json,
        state: {
          ...before.json.state,
          sheets: before.json.state.sheets.map(([id, sheet]) => [
            id,
            { ...sheet, json: { ...sheet.json, type: 'number' } },
          ]),
        },
      },
    };
    expect(decode(localStorage.getItem(KEY))).toEqual(expected);
  });

  it('save -> rehydrate in fresh stores gives the same session', async () => {
    localStorage.setItem(KEY, readFixture('1.5.4/localStorage.bits-sheets-storage.txt'));
    const first = await freshStores();
    first.stores.useSheetsStore.getState().persistState();

    const second = await freshStores();
    expect(sheetsState(second.stores.useSheetsStore, sessionSheet)).toEqual(SESSION_154);
  });
});

describe('session: 1.5.4 VS Code webview state', () => {
  it('rehydrates from getState() the same as from localStorage, without touching localStorage', async () => {
    jest.useFakeTimers();
    installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores } = await freshStores();

    // The same session, except that edits in VS Code never set isUnsaved
    expect(sheetsState(stores.useSheetsStore, sessionSheet)).toEqual({
      ...SESSION_154,
      isUnsaved: false,
    });
    expect(localStorage.length).toBe(0);
  });

  it('writes the session to setState() and sends the document after 300 ms', async () => {
    jest.useFakeTimers();
    const vscode = installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores } = await freshStores();

    stores.useSheetsStore
      .getState()
      .updateSheet('sheetA0000000000000001', { displayName: 'Renamed' });

    const saved = decode(vscode.state()[KEY]) as {
      json: { state: { sheets: [string, { json: { displayName: string } }][] } };
    };
    expect(saved.json.state.sheets[0][1].json.displayName).toBe('Renamed');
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

  it('the document the extension sends after "ready" replaces the rehydrated sheets', async () => {
    // R2 changes this: keep the session's view state for sheets the document still has.
    jest.useFakeTimers();
    installVsCode(readFixtureJson<VsCodeState>('1.5.4/vscode-state.json'));
    const { stores } = await freshStores();

    // What the vscode-session-data handler does (use-index-controller-handler.ts)
    stores.useSheetsStore.getState().loadWordsDocument(parseFixture('1.5.4/document.words.bineye'));
    jest.advanceTimersByTime(500);

    const [a] = sheetsState(stores.useSheetsStore, sessionSheet).sheets;
    expect(a).toMatchObject({
      focusedBlock: [null, null, null],
      scrollMap: { blocks: {}, vertical: null },
      flagOptions: [],
    });
    expect(stores.useSheetsStore.getState()).toMatchObject({
      activeSheetKey: 'sheetA0000000000000001',
      documentFile: { name: 'Untitled.words.bineye' },
      isUnsaved: true,
    });
  });
});

describe('session: feature/calculator', () => {
  async function rehydrated() {
    localStorage.setItem(
      KEY,
      readFixture('feature-calculator/localStorage.bits-sheets-storage.txt')
    );
    return freshStores();
  }

  it('rehydrates the number sheet with its view state and the calculator sheet', async () => {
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
        {
          type: 'calculator',
          id: 'sheetC0000000000000002',
          displayName: 'Calculator A',
          zoom: 1.25,
          pan: { x: -40, y: 12 },
          // The session keeps every node field, including converters/signed on color and bits
          // monitors that the document reader drops
          nodes: calculatorFixtureNodes(),
        },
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
    const n8s = calculator?.isCalculatorSheet() && calculator.nodes.find(n => n.id === 'n8s');
    expect(n8s && n8s.type === 'number' && n8s.data?.int).toBeInstanceOf(BitInt);
    expect(n8s && n8s.type === 'number' && n8s.data?.signMap).toBeInstanceOf(SignMap);
  });

  it('holds the same document data as the document fixture saved from the same state', async () => {
    const session = await rehydrated();
    const fromSession = sheetsState(session.stores.useSheetsStore, documentSheet).sheets;

    localStorage.clear();
    const document = await freshStores();
    document.stores.useSheetsStore
      .getState()
      .loadWordsDocument(parseFixture('feature-calculator/document.words.bineye'));
    const fromDocument = sheetsState(document.stores.useSheetsStore, documentSheet).sheets;

    expect(fromSession[0]).toEqual(fromDocument[0]);
    // Only difference: a document stores each connection once (v2 edges), so a transmitter port
    // that the session keeps as `null` (nothing connected any more) has no entry after loading
    const dropEmptyTransmitters = (node: unknown) => {
      const n = node as { connections: Record<string, unknown> };
      const connections = Object.fromEntries(
        Object.entries(n.connections).filter(
          ([port, ref]) => ref !== null || /^output-\d+-\d+$/.test(port)
        )
      );
      return { ...n, connections };
    };
    expect((fromSession[1] as { nodes: unknown[] }).nodes.map(dropEmptyTransmitters)).toEqual(
      (fromDocument[1] as { nodes: unknown[] }).nodes
    );
  });

  it('save -> rehydrate in fresh stores gives the same session, and the same stored value', async () => {
    const raw = readFixture('feature-calculator/localStorage.bits-sheets-storage.txt');
    const first = await rehydrated();
    const expected = sheetsState(first.stores.useSheetsStore, sessionSheet);
    first.stores.useSheetsStore.getState().persistState();
    expect(decode(localStorage.getItem(KEY))).toEqual(decode(raw));

    const second = await freshStores();
    expect(sheetsState(second.stores.useSheetsStore, sessionSheet)).toEqual(expected);
  });

  it('the calculator store gets the nodes when the sheet is activated', async () => {
    const { stores } = await rehydrated();
    stores.useSheetsStore.getState().setActiveSheet('sheetC0000000000000002');
    expect(stores.useCalculatorStore.getState().nodes.map(plainNode)).toEqual(
      calculatorFixtureNodes()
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

describe('session: unreadable', () => {
  it('a value that is not JSON: starts empty and the next write replaces it', async () => {
    // R2 changes this: keep the unreadable value under another key and tell the user.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    localStorage.setItem(KEY, 'not json');
    const { stores } = await freshStores();
    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);
    expect(localStorage.getItem(KEY)).toBe('not json');

    stores.useSheetsStore.getState().addSheet('number');
    expect(localStorage.getItem(KEY)).not.toBe('not json');
    expect(stores.useSheetsStore.getState().sheets.size).toBe(1);
  });

  it('an unknown superjson type name: starts empty and the next write replaces it', async () => {
    // R2 changes this: as above. 1.5.4 does the same with this branch's "calculatorsheet".
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const raw = readFixture('1.5.4/localStorage.bits-sheets-storage.txt').replace(
      /"bitssheet"/g,
      '"futuresheet"'
    );
    localStorage.setItem(KEY, raw);
    const { stores } = await freshStores();
    expect(stores.useSheetsStore.getState().sheets.size).toBe(0);

    stores.useSheetsStore.getState().addSheet('number');
    expect(localStorage.getItem(KEY)).not.toBe(raw);
  });
});
