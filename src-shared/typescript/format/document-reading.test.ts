/**
 * Golden tests: how documents are read (docs/en/architecture/formats/). Every entry point goes
 * through tryLoadDocumentData and the document codec: v1 is upgraded to v2 in memory, v2 is read,
 * newer versions are refused. Fixtures: __fixtures__/README.md.
 */
import i18n from 'i18next';
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { DocumentV2, parseDocument, toDocumentJson } from '@shared/format/document';
import { extractExtensionTemplate, readFixture, readFixtureJson } from './test-utils';

// Uninitialized i18next returns undefined for every key; return the key so errors are tellable
beforeEach(() => {
  jest.spyOn(i18n, 't').mockImplementation(((key: string) => key) as typeof i18n.t);
});
afterEach(() => jest.restoreAllMocks());

const ERRORS = {
  invalidJson: 'messages.document.load.invalidJson',
  invalidStructure: 'messages.document.load.invalidStructure',
  notToolDocument: 'messages.document.load.notToolDocument',
  newerVersion: 'messages.document.load.newerVersion',
  invalidSheetValue: 'messages.document.load.invalidSheetValue',
  invalidNodeValue: 'messages.document.load.invalidNodeValue',
};

const DEFS_64 = [
  { type: 'integer', bits: 64, visible: true },
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];
const DEFS_32 = DEFS_64.slice(1);

/** Load a fixture the way Open and the desktop start arguments do: from the file text */
function load(name: string) {
  return tryLoadDocumentData({ data: readFixture(name), showErrorSnack: false });
}

function loaded(name: string): DocumentV2 {
  const result = load(name);
  if (!result.success) {
    throw new Error(`${name} did not load: ${result.error}`);
  }
  return result.data;
}

function calculatorNodes(data: DocumentV2) {
  return data.sheets.flatMap(sheet => (sheet.type === 'calculator' ? sheet.nodes : []));
}

describe('document reading: entry points', () => {
  it('reads the same result from file text (Open, desktop) and parsed JSON (VS Code)', () => {
    for (const name of [
      '1.5.4/document.words.bineye',
      'extension-template/document.words.bineye',
      'feature-calculator/document.words.bineye',
      'v2/feature-calculator/document.words.bineye',
    ]) {
      const fromObject = tryLoadDocumentData({
        data: readFixtureJson(name),
        showErrorSnack: false,
      });
      expect(fromObject).toEqual(load(name));
      expect(parseDocument(readFixtureJson(name))).toMatchObject({
        success: true,
        document: loaded(name),
      });
    }
  });

  it('returns the words route on success', () => {
    const result = load('1.5.4/document.words.bineye');
    expect(result).toMatchObject({ success: true, tool: 'words', navigationRoute: '/tools/words' });
  });
});

describe('document reading: 1.5.4', () => {
  it('reads every field of the 1.5.4 document, upgraded to v2', () => {
    expect(loaded('1.5.4/document.words.bineye')).toEqual({
      tool: 'words',
      version: 2,
      sheets: [
        {
          id: 'sheetA0000000000000001',
          displayName: 'Number A',
          type: 'number', // added by the upgrade: 1.5.4 writes no type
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
          id: 'sheetB0000000000000002',
          displayName: 'Number B',
          type: 'number',
          int: 0xdeadbeefn,
          intResolution: 32,
          signMap: {},
          numberDefinitions: DEFS_32,
        },
      ],
    });
  });

  it('strips unknown keys', () => {
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      '1.5.4/document.words.bineye'
    );
    const withExtras = { ...doc, extra: 1, sheets: [{ ...doc.sheets[0], extra: 2 }] };
    const result = parseDocument(withExtras);
    if (!result.success) throw new Error('expected the document to load');
    expect(result.document).not.toHaveProperty('extra');
    expect(result.document.sheets[0]).not.toHaveProperty('extra');
  });

  it('fails the whole document when one sheet misses a required field', () => {
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      '1.5.4/document.words.bineye'
    );
    const { numberDefinitions: _, ...sheetB } = doc.sheets[1];
    expect(parseDocument({ ...doc, sheets: [doc.sheets[0], sheetB] })).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
  });
});

describe('document reading: extension template', () => {
  it('the fixture is what src-vscode/src/extension.ts writes', () => {
    expect(readFixtureJson('extension-template/document.words.bineye')).toEqual(
      extractExtensionTemplate('templateSheet00000001')
    );
  });

  it('reads int as a JSON number and adds the missing 64-bit definition row', () => {
    expect(loaded('extension-template/document.words.bineye').sheets).toEqual([
      {
        id: 'templateSheet00000001',
        displayName: 'Number A',
        type: 'number',
        int: 0n,
        intResolution: 64,
        signMap: {},
        numberDefinitions: DEFS_64,
      },
    ]);
  });
});

describe('document reading: feature/calculator (unreleased)', () => {
  const data = () => loaded('feature-calculator/document.words.bineye');

  it('reads the number sheet and the calculator sheet', () => {
    const [number, calculator] = data().sheets;
    expect(number).toEqual({
      id: 'sheetN0000000000000001',
      displayName: 'Number A',
      type: 'number',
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
    });
    expect(calculator).toMatchObject({
      id: 'sheetC0000000000000002',
      displayName: 'Calculator A',
      type: 'calculator',
      zoom: 1.25,
      pan: { x: -40, y: 12 },
    });
  });

  it('reads number node values as plain data: bigint, resolution and a sign map record', () => {
    const nodes = calculatorNodes(data());
    expect(nodes.find(n => n.id === 'n8s')).toEqual({
      id: 'n8s',
      type: 'number',
      x: 0,
      y: 0,
      refId: null,
      int: 0xf0n,
      intResolution: 8,
      signMap: { '0:8': true },
    });
    expect(nodes.find(n => n.id === 'link')).toEqual({
      id: 'link',
      type: 'number',
      x: 0,
      y: 480,
      refId: 'sheetN0000000000000001',
    });
  });

  it('reads every node kind, and every connection as one edge', () => {
    expect(toDocumentJson(data())).toEqual(
      readFixtureJson('v2/feature-calculator/document.words.bineye')
    );
    const calculator = data().sheets[1];
    if (calculator.type !== 'calculator') throw new Error('expected a calculator sheet');
    // One edge per receiver port in the v1 file
    expect(calculator.edges).toHaveLength(24);
    expect(calculator.edges).toContainEqual({
      from: { node: 'words', port: 'output-32-1' },
      to: { node: 'mnum2', port: 'input' },
    });
  });

  it('reads Integer Words selections from the output port keys, connected or not', () => {
    expect(calculatorNodes(data()).find(n => n.id === 'words')).toMatchObject({
      selectorType: 'integer-words',
      selections: [
        { bits: 32, index: 1 },
        { bits: 8, index: 0 },
      ],
    });
    expect(calculatorNodes(data()).find(n => n.id === 'rgba')).not.toHaveProperty('selections');
  });

  it('keeps converters/signed on color and bits monitors (the UI writes them)', () => {
    const nodes = calculatorNodes(data());
    expect(nodes.find(n => n.id === 'mcol')).toMatchObject({
      converters: ['A2', 'A8', 'A16'],
      signed: true,
    });
    expect(nodes.find(n => n.id === 'mbits')).toMatchObject({ signed: true });
    expect(nodes.find(n => n.id === 'mnum2')).toMatchObject({ converters: ['A16'], signed: false });
  });
});

describe('document reading: edge cases', () => {
  const sheet = (name: string, index = 0) => loaded(`edge-cases/${name}`).sheets[index];

  it('empty sheets', () => {
    expect(loaded('edge-cases/empty-sheets.words.bineye')).toEqual({
      tool: 'words',
      version: 2,
      sheets: [],
    });
  });

  it('int as a JSON number', () => {
    expect(sheet('int-number.words.bineye')).toMatchObject({ int: 255n });
  });

  it('int as a JSON number that is not a safe integer refuses the document, naming the sheet', () => {
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      'edge-cases/int-number.words.bineye'
    );
    const unsafe = { ...doc, sheets: [{ ...doc.sheets[0], int: 2 ** 53 }] };
    expect(parseDocument(unsafe)).toEqual({
      success: false,
      error: { code: 'invalidValue', sheet: { id: 'intNumber', displayName: 'Number A' } },
    });
  });

  it('int as a decimal string', () => {
    expect(sheet('int-decimal-string.words.bineye')).toMatchObject({ int: 0xffffffffn });
  });

  it('int as "0x0"', () => {
    expect(sheet('int-zero-hex.words.bineye')).toMatchObject({ int: 0n });
  });

  it("int as a negative decimal string is read as two's complement at its resolution", () => {
    expect(sheet('int-negative.words.bineye')).toMatchObject({
      int: 0xffffffffn,
      intResolution: 32,
    });
  });

  it('int wider than its resolution is masked to it', () => {
    expect(sheet('int-wider-than-resolution.words.bineye')).toMatchObject({
      int: 0xffffffffn,
      intResolution: 32,
    });
  });

  it('a garbage int refuses the document with an error that names the sheet', () => {
    expect(load('edge-cases/int-garbage.words.bineye')).toEqual({
      success: false,
      error: ERRORS.invalidSheetValue,
    });
    expect(i18n.t).toHaveBeenCalledWith(ERRORS.invalidSheetValue, { sheet: 'Number A' });
    expect(parseDocument(readFixture('edge-cases/int-garbage.words.bineye'))).toEqual({
      success: false,
      error: { code: 'invalidValue', sheet: { id: 'intGarbage', displayName: 'Number A' } },
    });
  });

  it('missing signMap and converters: an empty sign map, no converters', () => {
    const data = sheet('missing-signmap-converters.words.bineye');
    expect(data).toMatchObject({ id: 'noSignMap', int: 0x80000000n, signMap: {} });
    expect(data).not.toHaveProperty('converters');
  });

  it('numberDefinitions are normalized to the resolution: missing rows added, others dropped', () => {
    expect(sheet('number-definitions-missing-rows.words.bineye', 0)).toMatchObject({
      intResolution: 64,
      numberDefinitions: [
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: false },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ], // the float row is gone
    });
    expect(sheet('number-definitions-missing-rows.words.bineye', 1)).toMatchObject({
      intResolution: 16,
      numberDefinitions: [
        { type: 'integer', bits: 16, visible: true },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
    });
  });

  it('resolution 1024', () => {
    expect(sheet('resolution-1024.words.bineye')).toMatchObject({
      int: (1n << 1023n) | 1n,
      intResolution: 1024,
      signMap: { '0:1024': true },
    });
  });

  it('unknown converters are kept', () => {
    expect(sheet('converters-unknown.words.bineye')).toMatchObject({
      converters: ['F', 'A64', 'bogus'],
    });
  });

  it('an unknown calculator node type is kept opaque, with its edges (D7)', () => {
    const data = loaded('edge-cases/unknown-node-type.words.bineye');
    expect(data.sheets[1]).toMatchObject({
      nodes: [
        { id: 'mon', type: 'monitor', x: 0, y: 0, monitorType: 'bits' },
        { id: 'conv', type: 'converter', x: 0, y: 0 },
      ],
      edges: [{ from: { node: 'conv', port: 'output' }, to: { node: 'mon', port: 'input' } }],
    });
  });

  it('a document that says version 2 without sheet types is not a v2 document', () => {
    expect(load('edge-cases/version-2.words.bineye')).toEqual({
      success: false,
      error: ERRORS.notToolDocument,
    });
  });

  it('a v2 document is read as v2', () => {
    expect(parseDocument(readFixture('v2/1.5.4/document.words.bineye'))).toMatchObject({
      success: true,
      sourceVersion: 2,
      document: loaded('1.5.4/document.words.bineye'),
    });
  });

  it('version 99 is refused as made with a newer BinEye', () => {
    expect(load('edge-cases/version-99.words.bineye')).toEqual({
      success: false,
      error: ERRORS.newerVersion,
    });
    expect(parseDocument(readFixture('edge-cases/version-99.words.bineye'))).toEqual({
      success: false,
      error: { code: 'newerVersion', version: 99 },
    });
  });

  it('a tool other than words is an invalid structure', () => {
    expect(load('edge-cases/tool-other.words.bineye')).toEqual({
      success: false,
      error: ERRORS.invalidStructure,
    });
  });

  it('invalid JSON', () => {
    expect(load('edge-cases/invalid-json.words.bineye')).toEqual({
      success: false,
      error: ERRORS.invalidJson,
    });
  });

  it('version must be an integer above 0', () => {
    const doc = readFixtureJson<object>('edge-cases/empty-sheets.words.bineye');
    for (const version of [0, -1, 1.5, '1', undefined]) {
      expect(tryLoadDocumentData({ data: { ...doc, version }, showErrorSnack: false })).toEqual({
        success: false,
        error: ERRORS.invalidStructure,
      });
    }
  });
});
