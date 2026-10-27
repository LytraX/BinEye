/**
 * Golden tests: loading document fixtures into the stores and saving them again
 * (docs/en/architecture/formats/). They pin today's behaviour, including the parts marked
 * "R2 changes this". Fixtures: src-shared/typescript/format/__fixtures__/README.md.
 */
import { readFixtureJson } from '@shared/format/test-utils';
import { useBitsStore, useCalculatorStore, useSheetsStore } from './index';
import {
  bitsState,
  calculatorState,
  documentSheet,
  NUMBER_DOCUMENT_FIXTURES,
  parseDocument,
  parseFixture,
  sheetsState,
} from './format-test-utils';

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
  useSheetsStore.getState().loadWordsDocument(parseFixture(name), file);
}

function save(): string {
  return useSheetsStore.getState().getWordsDocument().toFileData();
}

function resetStores() {
  useSheetsStore.getState().reset();
  useBitsStore.getState().reset();
  useCalculatorStore.getState().reset();
  localStorage.clear();
}

beforeEach(resetStores);
afterAll(resetStores);

describe('loading documents into the stores', () => {
  it('1.5.4 document: sheets, file state and the bits store', () => {
    open('1.5.4/document.words.bineye', FILE);

    expect(sheetsState(useSheetsStore, documentSheet)).toEqual({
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
    const a = useSheetsStore.getState().sheets.get('sheetA0000000000000001');
    expect(a?.isNumberSheet() && [a.focusedBlock, a.scrollMap.vertical, a.flagOptions]).toEqual([
      [null, null, null],
      null,
      [],
    ]);

    expect(bitsState(useBitsStore)).toEqual({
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
    expect(calculatorState(useCalculatorStore).sheetId).toBe('');
  });

  it('a file without a path is marked unsaved; no file names it Untitled', () => {
    open('1.5.4/document.words.bineye', { name: 'Example.words.bineye' });
    expect(useSheetsStore.getState().isUnsaved).toBe(true);

    open('1.5.4/document.words.bineye');
    expect(useSheetsStore.getState()).toMatchObject({
      documentFile: { name: 'Untitled.words.bineye' },
      isUnsaved: true,
    });
  });

  it('reopening keeps the active sheet when the document has its id', () => {
    open('1.5.4/document.words.bineye', FILE);
    useSheetsStore.getState().setActiveSheet('sheetB0000000000000002');
    open('1.5.4/document.words.bineye', FILE);
    expect(useSheetsStore.getState().activeSheetKey).toBe('sheetB0000000000000002');
    expect(useBitsStore.getState().sheetId).toBe('sheetB0000000000000002');
  });

  it('extension template: fills the missing 64-bit definition row', () => {
    open('extension-template/document.words.bineye');
    expect(sheetsState(useSheetsStore, documentSheet).sheets).toEqual([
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
    expect(bitsState(useBitsStore)).toMatchObject({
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
    expect(useSheetsStore.getState().activeSheetKey).toBe('sheetN0000000000000001');
    expect(bitsState(useBitsStore)).toMatchObject({
      sheetId: 'sheetN0000000000000001',
      int: { value: 0x8000000000000001n, resolution: 64 },
      signMap: { '0:64': true },
      converters: ['A2', 'F'],
    });
    expect(calculatorState(useCalculatorStore).sheetId).toBe('');

    useSheetsStore.getState().setActiveSheet('sheetC0000000000000002');
    const calculator = calculatorState(useCalculatorStore);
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
      connections: {
        output: ['and:input-a', 'rgba:input', 'mcol:input'],
        'mapper-a': ['c32:input-color32'],
      },
    });
  });

  it('empty sheets: no sheets, no active sheet, the domain stores keep the previous sheet', () => {
    open('1.5.4/document.words.bineye', FILE);
    open('edge-cases/empty-sheets.words.bineye', FILE);
    expect(sheetsState(useSheetsStore, documentSheet)).toEqual({
      sheets: [],
      activeSheetKey: null,
      documentFile: FILE,
      isUnsaved: false,
    });
    // R2 changes this: loading a document should reset the domain stores it doesn't fill.
    expect(useBitsStore.getState().sheetId).toBe('sheetA0000000000000001');
  });

  it('numberDefinitions are rebuilt for the resolution: missing rows added, others dropped', () => {
    open('edge-cases/number-definitions-missing-rows.words.bineye');
    const [someRows, noRows] = sheetsState(useSheetsStore, documentSheet).sheets;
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
    expect(sheetsState(useSheetsStore, documentSheet).sheets[0]).toMatchObject({
      signMap: {},
      converters: undefined,
    });
    expect(bitsState(useBitsStore)).toMatchObject({ signMap: {}, converters: undefined });
  });

  it('resolution 1024', () => {
    open('edge-cases/resolution-1024.words.bineye');
    const defs = [1024, 512, 256, 128, 64, 32, 16, 8].map(bits => ({
      type: 'integer',
      bits,
      visible: bits !== 1024,
    }));
    expect(sheetsState(useSheetsStore, documentSheet).sheets[0]).toMatchObject({
      int: (1n << 1023n) | 1n,
      intResolution: 1024,
      signMap: { '0:1024': true },
      numberDefinitions: [...defs, { type: 'color32', bits: 32, visible: true }],
    });
    expect(bitsState(useBitsStore)).toMatchObject({
      int: { value: (1n << 1023n) | 1n, resolution: 1024 },
      signMap: { '0:1024': true },
    });
  });

  it('unknown converters are kept in the sheet and the bits store', () => {
    open('edge-cases/converters-unknown.words.bineye');
    expect(bitsState(useBitsStore).converters).toEqual(['F', 'A64', 'bogus']);
  });

  it('an int outside the resolution: the sheet keeps it, the bits store masks it', () => {
    // R2 changes this: normalize int to the resolution when reading.
    open('edge-cases/int-negative.words.bineye');
    expect(sheetsState(useSheetsStore, documentSheet).sheets[0]).toMatchObject({ int: -1n });
    expect(bitsState(useBitsStore).int).toEqual({ value: 0xffffffffn, resolution: 32 });

    open('edge-cases/int-wider-than-resolution.words.bineye');
    expect(sheetsState(useSheetsStore, documentSheet).sheets[0]).toMatchObject({
      int: 0x1ffffffffn,
    });
    expect(bitsState(useBitsStore).int).toEqual({ value: 0xffffffffn, resolution: 32 });
  });
});

describe('saving documents', () => {
  it('writes the 1.5.4 document back with only "type": "number" added', () => {
    const input = readFixtureJson<{ sheets: object[] }>('1.5.4/document.words.bineye');
    open('1.5.4/document.words.bineye', FILE);
    expect(JSON.parse(save())).toEqual({
      ...input,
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
      version: 1,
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

  it('writes feature/calculator as read, minus converters/signed on color and bits monitors', () => {
    // R2 changes this: extra node fields should survive a round trip (D7).
    const input = readFixtureJson<{ sheets: { nodes?: Record<string, unknown>[] }[] }>(
      'feature-calculator/document.words.bineye'
    );
    const expected = {
      ...input,
      sheets: input.sheets.map(sheet =>
        sheet.nodes
          ? {
              ...sheet,
              nodes: sheet.nodes.map(node => {
                if (node.type !== 'monitor' || node.monitorType === 'number') return node;
                const { converters: _c, signed: _s, ...rest } = node;
                return rest;
              }),
            }
          : sheet
      ),
    };
    open('feature-calculator/document.words.bineye', FILE);
    expect(JSON.parse(save())).toEqual(expected);
  });

  it('always writes version 1', () => {
    // R2 changes this: the writer writes the current format version.
    open('edge-cases/version-99.words.bineye');
    expect(JSON.parse(save())).toMatchObject({ version: 1 });
  });

  it('writes signMap always and omits converters when unset', () => {
    open('edge-cases/missing-signmap-converters.words.bineye');
    const [sheet] = (JSON.parse(save()) as { sheets: object[] }).sheets;
    expect(sheet).toHaveProperty('signMap', {});
    expect(sheet).not.toHaveProperty('converters');
  });

  it('writes a negative int as "0x-1", which the reader then rejects', () => {
    // R2 changes this: normalize to the resolution; never write a value the reader rejects.
    open('edge-cases/int-negative.words.bineye');
    const text = save();
    expect((JSON.parse(text) as { sheets: { int: string }[] }).sheets[0].int).toBe('0x-1');
    expect(() => parseDocument(text)).toThrow();
  });

  it('writes an int wider than the resolution unmasked', () => {
    // R2 changes this: mask to intResolution.
    open('edge-cases/int-wider-than-resolution.words.bineye');
    expect((JSON.parse(save()) as { sheets: { int: string }[] }).sheets[0].int).toBe('0x1ffffffff');
  });

  it.each([
    ...NUMBER_DOCUMENT_FIXTURES.filter(name => !name.includes('int-negative')),
    'feature-calculator/document.words.bineye',
  ])('load -> save -> load gives the same sheets: %s', name => {
    open(name, FILE);
    const first = sheetsState(useSheetsStore, documentSheet);
    const text = save();

    resetStores();
    useSheetsStore.getState().loadWordsDocument(parseDocument(text), FILE);
    expect(sheetsState(useSheetsStore, documentSheet)).toEqual(first);
  });

  it('save -> open -> save is stable for every saved document', () => {
    for (const name of [
      ...NUMBER_DOCUMENT_FIXTURES.filter(n => !n.includes('int-negative')),
      'feature-calculator/document.words.bineye',
    ]) {
      open(name, FILE);
      const first = save();
      resetStores();
      useSheetsStore.getState().loadWordsDocument(parseDocument(first), FILE);
      expect(JSON.parse(save())).toEqual(JSON.parse(first));
      resetStores();
    }
  });

  it('a new number sheet saves the defaults', () => {
    const sheet = useSheetsStore.getState().addSheet('number');
    expect(JSON.parse(save())).toEqual({
      tool: 'words',
      version: 1,
      sheets: [
        {
          id: sheet.id,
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
