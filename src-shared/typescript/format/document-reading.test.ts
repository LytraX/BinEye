/**
 * Golden tests: how today's code reads document files (docs/en/architecture/formats/). They pin
 * the current behaviour, including the parts marked "R2 changes this", so any change to what
 * BinEye reads shows up here. Fixtures: __fixtures__/README.md.
 */
import i18n from 'i18next';
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { parseWordsDocumentData, WordsDocumentData } from '@shared/tools/words/domain/sheet';
import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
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
};

const DEFS_32 = [
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];

/** Load a fixture the way Open and the desktop start arguments do: from the file text */
function load(name: string) {
  return tryLoadDocumentData({ data: readFixture(name), showErrorSnack: false });
}

function loaded(name: string): WordsDocumentData {
  const result = load(name);
  if (!result.success) {
    throw new Error(`${name} did not load: ${result.error}`);
  }
  return result.data;
}

/** Calculator node data with BitInt/SignMap replaced by plain values */
function plainNodes(data: WordsDocumentData) {
  return data.sheets.flatMap(sheet =>
    sheet.type === 'calculator'
      ? sheet.nodes.map(node =>
          node.type === 'number' && node.data
            ? {
                ...node,
                data: {
                  int: {
                    value: node.data.int.getValue(),
                    resolution: node.data.int.getResolution(),
                  },
                  signMap: Object.fromEntries(node.data.signMap.getMap()),
                },
              }
            : node
        )
      : []
  );
}

describe('document reading: entry points', () => {
  it('reads the same result from file text (Open, desktop) and parsed JSON (VS Code)', () => {
    for (const name of [
      '1.5.4/document.words.bineye',
      'extension-template/document.words.bineye',
      'feature-calculator/document.words.bineye',
    ]) {
      const fromObject = tryLoadDocumentData({
        data: readFixtureJson(name),
        showErrorSnack: false,
      });
      expect(fromObject).toEqual(load(name));
      expect(parseWordsDocumentData(readFixtureJson(name))).toEqual(loaded(name));
    }
  });

  it('returns the words route on success', () => {
    const result = load('1.5.4/document.words.bineye');
    expect(result).toMatchObject({ success: true, tool: 'words', navigationRoute: '/tools/words' });
  });
});

describe('document reading: 1.5.4', () => {
  it('reads every field of the 1.5.4 document', () => {
    expect(loaded('1.5.4/document.words.bineye')).toEqual({
      tool: 'words',
      version: 1,
      sheets: [
        {
          id: 'sheetA0000000000000001',
          displayName: 'Number A',
          type: 'number', // added by the schema default: 1.5.4 writes no type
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
    const data = parseWordsDocumentData(withExtras);
    expect(data).not.toHaveProperty('extra');
    expect(data?.sheets[0]).not.toHaveProperty('extra');
  });

  it('fails the whole document when one sheet misses a required field', () => {
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      '1.5.4/document.words.bineye'
    );
    const { numberDefinitions: _, ...sheetB } = doc.sheets[1];
    expect(parseWordsDocumentData({ ...doc, sheets: [doc.sheets[0], sheetB] })).toBeNull();
  });
});

describe('document reading: extension template', () => {
  it('the fixture is what src-vscode/src/extension.ts writes', () => {
    expect(readFixtureJson('extension-template/document.words.bineye')).toEqual(
      extractExtensionTemplate('templateSheet00000001')
    );
  });

  it('reads int as a JSON number and keeps the definitions without the 64-bit row', () => {
    expect(loaded('extension-template/document.words.bineye').sheets).toEqual([
      {
        id: 'templateSheet00000001',
        displayName: 'Number A',
        type: 'number',
        int: 0n,
        intResolution: 64,
        signMap: {},
        numberDefinitions: DEFS_32,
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

  it('revives number node data as BitInt and SignMap', () => {
    const calculator = data().sheets[1];
    if (calculator.type !== 'calculator') throw new Error('expected a calculator sheet');
    const n8s = calculator.nodes.find(n => n.id === 'n8s');
    expect(n8s?.type === 'number' && n8s.data?.int).toBeInstanceOf(BitInt);
    expect(n8s?.type === 'number' && n8s.data?.signMap).toBeInstanceOf(SignMap);
  });

  it('reads every node kind and connection as written', () => {
    const file = readFixtureJson<{ sheets: { nodes?: Record<string, unknown>[] }[] }>(
      'feature-calculator/document.words.bineye'
    );
    const expected = (file.sheets[1].nodes ?? []).map(node => {
      const { data, ...rest } = node as { data?: { int: { value: string; resolution: number } } };
      // Only number and monitor-number nodes keep their own extra fields (see the next test)
      const out: Record<string, unknown> = data
        ? { ...rest, data: { ...data, int: { ...data.int, value: BigInt(data.int.value) } } }
        : { ...rest };
      if (out.type === 'monitor' && out.monitorType !== 'number') {
        delete out.converters;
        delete out.signed;
      }
      return out;
    });
    expect(plainNodes(data())).toEqual(expected);
  });

  it('drops converters/signed from color and bits monitors (the UI writes them)', () => {
    // R2 changes this: unknown/extra node fields should be kept (D7), not stripped.
    const nodes = plainNodes(data());
    expect(nodes.find(n => n.id === 'mcol')).not.toHaveProperty('converters');
    expect(nodes.find(n => n.id === 'mbits')).not.toHaveProperty('signed');
    expect(nodes.find(n => n.id === 'mnum2')).toMatchObject({ converters: ['A16'], signed: false });
  });
});

describe('document reading: edge cases', () => {
  const sheet = (name: string, index = 0) => loaded(`edge-cases/${name}`).sheets[index];

  it('empty sheets', () => {
    expect(loaded('edge-cases/empty-sheets.words.bineye')).toEqual({
      tool: 'words',
      version: 1,
      sheets: [],
    });
  });

  it('int as a JSON number', () => {
    expect(sheet('int-number.words.bineye')).toMatchObject({ int: 255n });
  });

  it('int as a JSON number that is not a safe integer fails the whole document', () => {
    // R2 changes this: report the sheet instead of rejecting the document.
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      'edge-cases/int-number.words.bineye'
    );
    const unsafe = { ...doc, sheets: [{ ...doc.sheets[0], int: 2 ** 53 }] };
    expect(parseWordsDocumentData(unsafe)).toBeNull();
  });

  it('int as a decimal string', () => {
    expect(sheet('int-decimal-string.words.bineye')).toMatchObject({ int: 0xffffffffn });
  });

  it('int as "0x0"', () => {
    expect(sheet('int-zero-hex.words.bineye')).toMatchObject({ int: 0n });
  });

  it('int as a negative decimal string is accepted as a negative bigint', () => {
    // R2 changes this: normalize to the resolution (the writer then emits "0x-1", see the store tests).
    expect(sheet('int-negative.words.bineye')).toMatchObject({ int: -1n, intResolution: 32 });
  });

  it('int wider than its resolution is kept as is', () => {
    // R2 changes this: mask to intResolution.
    expect(sheet('int-wider-than-resolution.words.bineye')).toMatchObject({
      int: 0x1ffffffffn,
      intResolution: 32,
    });
  });

  it('a garbage int fails the whole document', () => {
    // R2 changes this: a per-sheet error instead of rejecting the document. (1.5.4 accepted it
    // in the schema and then threw in loadWordsDocument.)
    expect(load('edge-cases/int-garbage.words.bineye')).toEqual({
      success: false,
      error: ERRORS.notToolDocument,
    });
  });

  it('missing signMap and converters', () => {
    const data = sheet('missing-signmap-converters.words.bineye');
    expect(data).toMatchObject({ id: 'noSignMap', int: 0x80000000n });
    expect(data).not.toHaveProperty('signMap');
    expect(data).not.toHaveProperty('converters');
  });

  it('numberDefinitions with rows missing are read as written (filled in by the store)', () => {
    expect(sheet('number-definitions-missing-rows.words.bineye', 0)).toMatchObject({
      intResolution: 64,
      numberDefinitions: [
        { type: 'integer', bits: 16, visible: false },
        { type: 'float', bits: 32, visible: true },
      ],
    });
    expect(sheet('number-definitions-missing-rows.words.bineye', 1)).toMatchObject({
      intResolution: 16,
      numberDefinitions: [],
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

  it('an unknown calculator node type fails the whole document', () => {
    // R2 changes this: keep unknown node kinds opaque and load the rest (D7).
    expect(load('edge-cases/unknown-node-type.words.bineye')).toEqual({
      success: false,
      error: ERRORS.notToolDocument,
    });
  });

  it('version 2 is accepted', () => {
    // R2 changes this: version 2 is the new format and goes through the v2 codec.
    expect(loaded('edge-cases/version-2.words.bineye')).toMatchObject({ version: 2 });
  });

  it('version 99 is accepted', () => {
    // R2 changes this: refuse a version newer than supported, with a "newer BinEye" message.
    expect(loaded('edge-cases/version-99.words.bineye')).toMatchObject({ version: 99 });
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
