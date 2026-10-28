/**
 * Golden tests: loading document fixtures into the stores and saving them again
 * (docs/en/architecture/formats/). Loading goes through the document codec into the document
 * store; saving writes the document store's document as v2.
 * Fixtures: src-shared/typescript/format/__fixtures__/README.md.
 */
import { readFixtureJson } from '@shared/format/test-utils';
import { isWordsDocumentData } from '@shared/format/__frozen__/v1-1.5.4';
import { serializeDocument } from '@shared/format/document';
import {
  addSheet,
  openDocument,
  setActiveSheet,
  useBitsStore,
  useCalculatorStore,
  useDocumentStore,
  useViewStateStore,
} from './index';
import {
  bitsState,
  CALCULATOR_DOCUMENT_FIXTURES,
  calculatorState,
  documentSheet,
  NUMBER_DOCUMENT_FIXTURES,
  parseDocument,
  parseFixture,
  sessionSheet,
  sheetsState,
  v2FixtureName,
} from './format-test-utils';

const stores = { useDocumentStore, useViewStateStore, useCalculatorStore };

const FILE = { name: 'Example.words.bineye', path: 'C:\\Users\\me\\Example.words.bineye' };

const DEFS_64 = [
  { type: 'integer', bits: 64, visible: true },
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];
const DEFS_32 = DEFS_64.slice(1);

function open(name: string, file?: { name: string; path?: string }) {
  openDocument(parseFixture(name), file);
}

function save(): string {
  return serializeDocument(useDocumentStore.getState().getDocument());
}

function resetStores() {
  useDocumentStore.getState().reset();
  useViewStateStore.getState().reset();
  useBitsStore.getState().reset();
  useCalculatorStore.getState().reset();
  localStorage.clear();
}

beforeEach(resetStores);
afterAll(resetStores);

describe('loading documents into the stores', () => {
  it('1.5.4 document: sheets, file state and the bits store', () => {
    open('1.5.4/document.words.bineye', FILE);

    expect(sheetsState(stores, documentSheet)).toEqual({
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
        },
      ],
      activeSheetKey: 'sheetA0000000000000001',
      documentFile: FILE,
      isUnsaved: false,
    });

    // View state isn't in documents: it starts from the defaults
    const a = sheetsState(stores, sessionSheet).sheets[0] as Record<string, { vertical: null }>;
    expect([a.focusedBlock, a.scrollMap.vertical, a.flagOptions]).toEqual([
      [null, null, null],
      null,
      [],
    ]);

    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore)).toEqual({
      sheetId: 'sheetA0000000000000001',
      int: { value: 0x1122334455667788n, resolution: 64 },
      intResolution: 64,
      focusedBlock: [null, null, null],
      signMap: { '0:64': true, '1:8': true },
      numberDefinitions: [
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: false },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
      converters: ['A2', 'A16'],
      flagOptions: [],
      scrollVertical: null,
    });
    // No calculator sheet: the calculator store is untouched
    expect(calculatorState(stores).sheetId).toBe('');
  });

  it('a file without a path is marked unsaved; no file names it Untitled', () => {
    open('1.5.4/document.words.bineye', { name: 'Example.words.bineye' });
    expect(sheetsState(stores, documentSheet).isUnsaved).toBe(true);

    open('1.5.4/document.words.bineye');
    expect(sheetsState(stores, documentSheet)).toMatchObject({
      documentFile: { name: 'Untitled.words.bineye' },
      isUnsaved: true,
    });
  });

  it('reopening keeps the active sheet when the document has its id', () => {
    open('1.5.4/document.words.bineye', FILE);
    setActiveSheet('sheetB0000000000000002');
    open('1.5.4/document.words.bineye', FILE);
    expect(sheetsState(stores, documentSheet).activeSheetKey).toBe('sheetB0000000000000002');
    expect(useBitsStore.getState().sheetId).toBe('sheetB0000000000000002');
  });

  it('extension template: fills the missing 64-bit definition row', () => {
    open('extension-template/document.words.bineye');
    expect(sheetsState(stores, documentSheet).sheets).toEqual([
      {
        type: 'number',
        id: 'templateSheet00000001',
        displayName: 'Number A',
        int: 0n,
        intResolution: 64,
        signMap: {},
        numberDefinitions: DEFS_64,
        converters: undefined,
      },
    ]);
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore)).toMatchObject({
      int: { value: 0n, resolution: 64 },
      numberDefinitions: DEFS_64,
      converters: undefined,
    });
  });

  it('feature/calculator: the calculator store gets the sheet when it becomes active', () => {
    open('feature-calculator/document.words.bineye', FILE);
    const file = readFixtureJson<{ sheets: { nodes?: { id: string }[] }[] }>(
      'feature-calculator/document.words.bineye'
    );

    // The number sheet comes first, so it is active; the calculator store is not set yet
    expect(sheetsState(stores, documentSheet).activeSheetKey).toBe('sheetN0000000000000001');
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore)).toMatchObject({
      sheetId: 'sheetN0000000000000001',
      int: { value: 0x8000000000000001n, resolution: 64 },
      signMap: { '0:64': true },
      converters: ['A2', 'F'],
    });
    expect(calculatorState(stores).sheetId).toBe('');

    setActiveSheet('sheetC0000000000000002');
    const calculator = calculatorState(stores);
    expect(calculator).toMatchObject({
      sheetId: 'sheetC0000000000000002',
      zoom: 1.25,
      pan: { x: -40, y: 12 },
      bitsSheetReferences: {
        sheetN0000000000000001: {
          id: 'sheetN0000000000000001',
          displayName: 'Number A',
          int: { value: 0x8000000000000001n, resolution: 64 },
          signMap: { '0:64': true },
        },
      },
    });
    expect(calculator.nodes.map(n => (n as { id: string }).id)).toEqual(
      file.sheets[1].nodes?.map(n => n.id)
    );
    expect(calculator.nodes.find(n => (n as { id: string }).id === 'n32')).toEqual({
      id: 'n32',
      type: 'number',
      x: 0,
      y: 240,
      refId: null,
      data: { int: { value: 0xaabbccddn, resolution: 32 }, signMap: {} },
    });
    // Its connections are edges in the store, each once
    expect(calculator.edges.filter(edge => edge.from.node === 'n32')).toEqual([
      { from: { node: 'n32', port: 'output' }, to: { node: 'and', port: 'input-a' } },
      { from: { node: 'n32', port: 'mapper-a' }, to: { node: 'c32', port: 'input-color32' } },
      { from: { node: 'n32', port: 'output' }, to: { node: 'rgba', port: 'input' } },
      { from: { node: 'n32', port: 'output' }, to: { node: 'mcol', port: 'input' } },
    ]);
  });

  it('empty sheets: no sheets, no active sheet, the domain stores are reset', () => {
    open('feature-calculator/document.words.bineye', FILE);
    setActiveSheet('sheetC0000000000000002');
    open('edge-cases/empty-sheets.words.bineye', FILE);
    expect(sheetsState(stores, documentSheet)).toEqual({
      sheets: [],
      activeSheetKey: null,
      documentFile: FILE,
      isUnsaved: false,
    });
    expect(useBitsStore.getState().sheetId).toBe('');
    expect(calculatorState(stores)).toMatchObject({ sheetId: '', nodes: [] });
  });

  it('a document without a calculator sheet resets the calculator store', () => {
    open('feature-calculator/document.words.bineye', FILE);
    setActiveSheet('sheetC0000000000000002');
    open('1.5.4/document.words.bineye', FILE);
    expect(useBitsStore.getState().sheetId).toBe('sheetA0000000000000001');
    expect(calculatorState(stores)).toMatchObject({ sheetId: '', nodes: [] });
  });

  it('numberDefinitions are rebuilt for the resolution: missing rows added, others dropped', () => {
    open('edge-cases/number-definitions-missing-rows.words.bineye');
    const [someRows, noRows] = sheetsState(stores, documentSheet).sheets;
    expect(someRows).toMatchObject({
      intResolution: 64,
      numberDefinitions: [
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: false },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ], // the float row is gone
    });
    expect(noRows).toMatchObject({
      intResolution: 16,
      numberDefinitions: [
        { type: 'integer', bits: 16, visible: true },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
    });
  });

  it('missing signMap and converters become an empty map and undefined', () => {
    open('edge-cases/missing-signmap-converters.words.bineye');
    expect(sheetsState(stores, documentSheet).sheets[0]).toMatchObject({
      signMap: {},
      converters: undefined,
    });
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore)).toMatchObject({
      signMap: {},
      converters: undefined,
    });
  });

  it('resolution 1024', () => {
    open('edge-cases/resolution-1024.words.bineye');
    const defs = [1024, 512, 256, 128, 64, 32, 16, 8].map(bits => ({
      type: 'integer',
      bits,
      visible: bits !== 1024,
    }));
    expect(sheetsState(stores, documentSheet).sheets[0]).toMatchObject({
      int: (1n << 1023n) | 1n,
      intResolution: 1024,
      signMap: { '0:1024': true },
      numberDefinitions: [...defs, { type: 'color32', bits: 32, visible: true }],
    });
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore)).toMatchObject({
      int: { value: (1n << 1023n) | 1n, resolution: 1024 },
      signMap: { '0:1024': true },
    });
  });

  it('unknown converters are kept in the sheet and the bits store', () => {
    open('edge-cases/converters-unknown.words.bineye');
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore).converters).toEqual([
      'F',
      'A64',
      'bogus',
    ]);
  });

  it('an int outside the resolution: the sheet and the bits store get it masked', () => {
    open('edge-cases/int-negative.words.bineye');
    expect(sheetsState(stores, documentSheet).sheets[0]).toMatchObject({
      int: 0xffffffffn,
    });
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore).int).toEqual({
      value: 0xffffffffn,
      resolution: 32,
    });

    open('edge-cases/int-wider-than-resolution.words.bineye');
    expect(sheetsState(stores, documentSheet).sheets[0]).toMatchObject({
      int: 0xffffffffn,
    });
    expect(bitsState(useBitsStore, useDocumentStore, useViewStateStore).int).toEqual({
      value: 0xffffffffn,
      resolution: 32,
    });
  });

  it('feature/calculator: Integer Words selections stay node data; their ports are edge ends', () => {
    open('feature-calculator/document.words.bineye', FILE);
    setActiveSheet('sheetC0000000000000002');
    const { nodes, edges } = calculatorState(stores);
    const words = nodes.find(n => (n as { id: string }).id === 'words');
    expect(words).toEqual({
      id: 'words',
      type: 'selector',
      x: 600,
      y: 360,
      selectorType: 'integer-words',
      selections: [
        { bits: 32, index: 1 },
        { bits: 8, index: 0 },
      ],
    });
    expect(edges.filter(edge => edge.from.node === 'words' || edge.to.node === 'words')).toEqual([
      { from: { node: 'n64', port: 'output' }, to: { node: 'words', port: 'input' } },
      { from: { node: 'words', port: 'output-32-1' }, to: { node: 'mnum2', port: 'input' } },
    ]);
  });

  it('an unknown node type goes into the calculator store as is, with its edges', () => {
    open('edge-cases/v2-unknown-node-type.words.bineye', FILE);
    const { nodes, edges } = calculatorState(stores);
    expect(edges.filter(edge => edge.from.node === 'comp' || edge.to.node === 'comp')).toEqual([
      { from: { node: 'num', port: 'output' }, to: { node: 'comp', port: 'input-low' } },
      { from: { node: 'comp', port: 'output' }, to: { node: 'mon', port: 'input' } },
    ]);
    expect(nodes.find(n => (n as { id: string }).id === 'comp')).toEqual({
      id: 'comp',
      type: 'composer',
      x: 300,
      y: 0,
      parts: [
        { bits: 8, label: 'low' },
        { bits: 8, label: 'high' },
      ],
      options: { endianness: 'little', pad: null },
      note: 'made by a newer 2.x',
    });
  });

  it('a known node type with an unknown subtype goes into the calculator store as is (D7)', () => {
    open('edge-cases/v2-unknown-node-subtype.words.bineye', FILE);
    const { nodes, edges } = calculatorState(stores);
    const file = readFixtureJson<{ sheets: { nodes: object[]; edges: object[] }[] }>(
      'edge-cases/v2-unknown-node-subtype.words.bineye'
    ).sheets[0];
    expect(nodes.filter(n => ['graph', 'split'].includes((n as { id: string }).id))).toEqual(
      file.nodes.slice(1, 3)
    );
    expect(edges).toEqual(file.edges);
  });

  it('an operation with an unknown operation goes into the calculator store as is (D7)', () => {
    open('edge-cases/v2-unknown-operation.words.bineye', FILE);
    const { nodes, edges } = calculatorState(stores);
    const file = readFixtureJson<{ sheets: { nodes: object[]; edges: object[] }[] }>(
      'edge-cases/v2-unknown-operation.words.bineye'
    ).sheets[0];
    expect(nodes.find(n => (n as { id: string }).id === 'sum')).toEqual(file.nodes[2]);
    expect(edges).toEqual(file.edges);
  });
});

describe('saving documents', () => {
  it('writes the 1.5.4 document back as v2: version 2 and "type": "number" added', () => {
    const input = readFixtureJson<{ sheets: object[] }>('1.5.4/document.words.bineye');
    open('1.5.4/document.words.bineye', FILE);
    expect(JSON.parse(save())).toEqual({
      ...input,
      version: 2,
      sheets: input.sheets.map(sheet => ({ ...sheet, type: 'number' })),
    });
  });

  it('writes JSON with a 2-space indent and no trailing newline', () => {
    open('1.5.4/document.words.bineye', FILE);
    const text = save();
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));
  });

  it('writes the extension template normalized: hex int, all definition rows, type', () => {
    open('extension-template/document.words.bineye');
    expect(JSON.parse(save())).toEqual({
      tool: 'words',
      version: 2,
      sheets: [
        {
          id: 'templateSheet00000001',
          displayName: 'Number A',
          type: 'number',
          int: '0x0',
          intResolution: 64,
          signMap: {},
          numberDefinitions: DEFS_64,
        },
      ],
    });
  });

  it('writes feature/calculator as v2: edges, selections, hex values, all monitor fields', () => {
    open('feature-calculator/document.words.bineye', FILE);
    expect(JSON.parse(save())).toEqual(
      readFixtureJson('v2/feature-calculator/document.words.bineye')
    );
  });

  it('writes the current format version', () => {
    open('1.5.4/document.words.bineye');
    expect(JSON.parse(save())).toMatchObject({ version: 2 });
  });

  it('writes signMap always and omits converters when unset', () => {
    open('edge-cases/missing-signmap-converters.words.bineye');
    const [sheet] = (JSON.parse(save()) as { sheets: object[] }).sheets;
    expect(sheet).toHaveProperty('signMap', {});
    expect(sheet).not.toHaveProperty('converters');
  });

  it("writes a negative int as two's complement at its resolution, which reads back", () => {
    open('edge-cases/int-negative.words.bineye');
    const text = save();
    expect((JSON.parse(text) as { sheets: { int: string }[] }).sheets[0].int).toBe('0xffffffff');
    expect(parseDocument(text).sheets[0]).toMatchObject({ int: 0xffffffffn });
  });

  it('writes an int wider than the resolution masked', () => {
    open('edge-cases/int-wider-than-resolution.words.bineye');
    expect((JSON.parse(save()) as { sheets: { int: string }[] }).sheets[0].int).toBe('0xffffffff');
  });

  it('masks a sheet value set outside the resolution in the session', () => {
    const id = addSheet('number');
    useDocumentStore.getState().setNumberResolution(id, 32);
    useDocumentStore.getState().setNumberValue(id, -1n);
    const saved = JSON.parse(save()) as { sheets: { int: string }[] };
    expect(saved.sheets[0].int).toBe('0xffffffff');
    expect(isWordsDocumentData(saved)).toBe(true);
  });

  it.each([...NUMBER_DOCUMENT_FIXTURES, ...CALCULATOR_DOCUMENT_FIXTURES])(
    'load -> save gives the expected v2 fixture: %s',
    name => {
      open(name, FILE);
      expect(JSON.parse(save())).toEqual(readFixtureJson(v2FixtureName(name)));
    }
  );

  it('an unknown node type and its edges survive load -> save unchanged', () => {
    open('edge-cases/v2-unknown-node-type.words.bineye', FILE);
    expect(JSON.parse(save())).toEqual(
      readFixtureJson('edge-cases/v2-unknown-node-type.words.bineye')
    );
  });

  it('an unknown node subtype and its edges survive load -> save unchanged', () => {
    const name = 'edge-cases/v2-unknown-node-subtype.words.bineye';
    open(name, FILE);
    const text = save();
    expect(JSON.parse(text)).toEqual(readFixtureJson(name));
    // Fields in their order, too
    expect(text).toBe(JSON.stringify(readFixtureJson(name), null, 2));
  });

  it('an unknown operation and its edges survive load -> save byte for byte', () => {
    const name = 'edge-cases/v2-unknown-operation.words.bineye';
    open(name, FILE);
    expect(save()).toBe(JSON.stringify(readFixtureJson(name), null, 2));
  });

  it.each([...NUMBER_DOCUMENT_FIXTURES, ...CALCULATOR_DOCUMENT_FIXTURES])(
    'load -> save -> load gives the same sheets: %s',
    name => {
      open(name, FILE);
      const first = sheetsState(stores, documentSheet);
      const text = save();

      resetStores();
      openDocument(parseDocument(text), FILE);
      expect(sheetsState(stores, documentSheet)).toEqual(first);
    }
  );

  it('save -> open -> save is stable for every saved document', () => {
    for (const name of [...NUMBER_DOCUMENT_FIXTURES, ...CALCULATOR_DOCUMENT_FIXTURES]) {
      open(name, FILE);
      const first = save();
      resetStores();
      openDocument(parseDocument(first), FILE);
      expect(JSON.parse(save())).toEqual(JSON.parse(first));
      resetStores();
    }
  });

  it('a new number sheet saves the defaults', () => {
    const id = addSheet('number');
    expect(JSON.parse(save())).toEqual({
      tool: 'words',
      version: 2,
      sheets: [
        {
          id,
          displayName: 'Number A',
          type: 'number',
          int: '0x0',
          intResolution: 64,
          signMap: {},
          numberDefinitions: DEFS_64,
        },
      ],
    });
  });
});
