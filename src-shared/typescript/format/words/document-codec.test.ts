/**
 * The document codec (document/): v1 upgrade against the expected v2 fixtures, v2 round trips,
 * opaque nodes (D7), version and value errors. Spec: docs/en/architecture/formats/DOCUMENT_V2.md.
 */
import {
  type CalculatorSheetV2,
  detectDocumentVersion,
  DocumentV2,
  hasUnknownKind,
  isOpaqueNode,
  NodeV2,
  OPERATION_FLAGS,
  parseDocument,
  serializeDocument,
  toDocumentJson,
  upgradeV1ToV2,
} from './index';
import { DocumentV1Schema } from '../__frozen__/document-v1';
import { listFixtures, readFixture, readFixtureJson } from '../test-utils';

/** Every legacy fixture with an expected v2 fixture (the ones that load) */
const UPGRADED = [
  '1.5.4/document.words.bineye',
  'extension-template/document.words.bineye',
  'feature-calculator/document.words.bineye',
  ...listFixtures('v2/edge-cases')
    .filter(name => !name.startsWith('v2-'))
    .map(name => `edge-cases/${name}`),
];

const V2_FIXTURES = [
  ...['1.5.4', 'extension-template', 'feature-calculator'].map(
    folder => `v2/${folder}/document.words.bineye`
  ),
  ...listFixtures('v2/edge-cases').map(name => `v2/edge-cases/${name}`),
  'edge-cases/v2-unknown-node-type.words.bineye',
  'edge-cases/v2-unknown-node-subtype.words.bineye',
  'edge-cases/v2-bit-range.words.bineye',
  'edge-cases/v2-composer-converter.words.bineye',
  'edge-cases/v2-unknown-operation.words.bineye',
  'edge-cases/v2-switch-led.words.bineye',
  'edge-cases/v2-gates-composites.words.bineye',
  'edge-cases/v2-names.words.bineye',
  ...listFixtures('export').map(name => `export/${name}`),
];

function read(input: unknown): DocumentV2 {
  const result = parseDocument(input);
  if (!result.success) {
    throw new Error(`did not load: ${JSON.stringify(result.error)}`);
  }
  return result.document;
}

/** A minimal v1 document around one calculator sheet's nodes */
function v1Calculator(nodes: object[]) {
  return {
    tool: 'words',
    version: 1,
    sheets: [
      {
        id: 'calc',
        displayName: 'Calculator A',
        type: 'calculator',
        zoom: 1,
        pan: { x: 0, y: 0 },
        nodes,
      },
    ],
  };
}

/** A minimal v2 document around one calculator sheet */
function v2Calculator(nodes: object[], edges: object[] = []) {
  return {
    tool: 'words',
    version: 2,
    sheets: [
      {
        id: 'calc',
        displayName: 'Calculator A',
        type: 'calculator',
        zoom: 1,
        pan: { x: 0, y: 0 },
        nodes,
        edges,
      },
    ],
  };
}

const NUM = { id: 'num', type: 'number', x: 0, y: 0, refId: null, int: '0x1', intResolution: 8 };
const MON = { id: 'mon', type: 'monitor', x: 0, y: 0, monitorType: 'bits' };
const MON2 = { id: 'mon2', type: 'monitor', x: 0, y: 0, monitorType: 'bits' };

describe('document codec: v1 upgrade', () => {
  it('has an expected v2 fixture for every legacy fixture that loads', () => {
    const legacy = [
      '1.5.4/document.words.bineye',
      'extension-template/document.words.bineye',
      'feature-calculator/document.words.bineye',
      ...listFixtures('edge-cases').map(name => `edge-cases/${name}`),
    ].filter(name => parseDocument(readFixture(name)).success && !name.includes('/v2-'));
    expect(legacy.sort()).toEqual([...UPGRADED].sort());
  });

  it.each(UPGRADED)('%s -> upgrade -> equals its v2 fixture', name => {
    const result = parseDocument(readFixture(name));
    expect(result).toMatchObject({ success: true, sourceVersion: 1 });
    expect(toDocumentJson(read(readFixture(name)))).toEqual(readFixtureJson(`v2/${name}`));
  });

  it('upgradeV1ToV2 is structural: v1 integers are passed on as written', () => {
    const v1 = DocumentV1Schema.parse(readFixtureJson('edge-cases/int-negative.words.bineye'));
    const upgraded = upgradeV1ToV2(v1);
    expect(upgraded).toMatchObject({ version: 2, sheets: [{ type: 'number', int: '-1' }] });
    // ...and does not change its input
    expect(v1).toEqual(
      DocumentV1Schema.parse(readFixtureJson('edge-cases/int-negative.words.bineye'))
    );
  });

  it('a Number node without data is read as 0 at 64 bits', () => {
    const doc = read(
      v1Calculator([{ id: 'n', type: 'number', x: 0, y: 0, refId: null, connections: {} }])
    );
    expect(doc.sheets[0]).toMatchObject({
      nodes: [{ id: 'n', refId: null, int: 0n, intResolution: 64, signMap: {} }],
    });
  });

  it('a Number Link drops data; a transmitter array without a receiver string is not an edge', () => {
    const doc = read(
      v1Calculator([
        {
          id: 'link',
          type: 'number',
          x: 0,
          y: 0,
          refId: 'sheetA',
          data: { int: { value: '1', resolution: 8 } },
          connections: { output: ['mon:input'] },
        },
        { ...MON, connections: {} },
      ])
    );
    expect(doc.sheets[0]).toEqual(
      expect.objectContaining({
        nodes: [{ id: 'link', type: 'number', x: 0, y: 0, refId: 'sheetA' }, MON],
        edges: [],
      })
    );
  });

  it('refuses an unreadable node value, naming the sheet and the node', () => {
    expect(
      parseDocument(
        v1Calculator([
          {
            id: 'bad',
            type: 'number',
            x: 0,
            y: 0,
            refId: null,
            data: { int: { value: 'zz', resolution: 8 } },
            connections: {},
          },
        ])
      )
    ).toEqual({
      success: false,
      error: {
        code: 'invalidValue',
        sheet: { id: 'calc', displayName: 'Calculator A' },
        node: 'bad',
      },
    });
  });
});

describe('document codec: v2', () => {
  it.each(V2_FIXTURES)('%s -> parse -> serialize -> parse gives the same structure', name => {
    const first = read(readFixture(name));
    const text = serializeDocument(first);
    expect(read(text)).toEqual(first);
    // The fixtures are normalized, so writing them gives the same JSON
    expect(JSON.parse(text)).toEqual(readFixtureJson(name));
  });

  it('serializes as JSON with a 2-space indent and no trailing newline', () => {
    const text = serializeDocument(read(readFixture('1.5.4/document.words.bineye')));
    expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2));
    expect(text.endsWith('}')).toBe(true);
  });

  it('an unknown node type round-trips unchanged, edges included, fields in their order', () => {
    const input = readFixture('edge-cases/v2-unknown-node-type.words.bineye');
    const doc = read(input);
    expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    expect(doc.sheets[0]).toMatchObject({
      nodes: [
        { id: 'num' },
        {
          id: 'comp',
          type: 'composer',
          parts: [
            { bits: 8, label: 'low' },
            { bits: 8, label: 'high' },
          ],
          options: { endianness: 'little', pad: null },
        },
        { id: 'mon' },
      ],
    });
  });

  it('a node’s name is written as it was read, whatever its kind, its length or another’s', () => {
    const input = readFixtureJson<{ sheets: { nodes?: { name?: string }[] }[] }>(
      'edge-cases/v2-names.words.bineye'
    );
    const written = JSON.parse(serializeDocument(read(input))) as typeof input;
    const names = (document: typeof input) => document.sheets[1].nodes?.map(node => node.name);
    expect(names(written)).toEqual(names(input));
  });

  it('a name that is no text reads as none, and the rest of the node stays', () => {
    for (const name of [5, null, true, { en: 'Key' }]) {
      const doc = read(v2Calculator([{ id: 's', type: 'switch', x: 1, y: 2, on: true, name }]));
      expect((doc.sheets[0] as CalculatorSheetV2).nodes[0].name).toBeUndefined();
      expect(toDocumentJson(doc).sheets[0]).toMatchObject({
        nodes: [{ id: 's', type: 'switch', x: 1, y: 2, on: true }],
      });
      expect(serializeDocument(doc)).not.toContain('name"');
    }
  });

  it('an unknown node needs id, type, x and y', () => {
    expect(parseDocument(v2Calculator([{ id: 'u', type: 'future', x: 0 }]))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
  });

  it('a known node type with invalid fields is not taken as opaque', () => {
    const monitor = { id: 'm', type: 'monitor', x: 0, y: 0, monitorType: 'number' };
    expect(parseDocument(v2Calculator([{ ...monitor, signed: 'yes' }]))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
    // A subtype field that isn't a string, or is missing, is invalid, not an unknown subtype
    for (const monitorType of [42, null, undefined]) {
      expect(parseDocument(v2Calculator([{ ...monitor, monitorType }]))).toEqual({
        success: false,
        error: { code: 'notToolDocument' },
      });
    }
    // The same for an operation (an unknown operation string is kept opaque, see below), and a
    // known operation with an invalid field
    const operation = { id: 'o', type: 'operation', x: 0, y: 0 };
    for (const node of [
      { ...operation, operation: 42 },
      { ...operation, operation: null },
      operation,
      { ...operation, operation: 'bitwise-and', inputCount: 'two' },
    ]) {
      expect(parseDocument(v2Calculator([node]))).toEqual({
        success: false,
        error: { code: 'notToolDocument' },
      });
    }
  });

  it('an operation node with an unknown operation round-trips unchanged, edges included (D7)', () => {
    const input = readFixture('edge-cases/v2-unknown-operation.words.bineye');
    const doc = read(input);
    expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    const { nodes, edges } = doc.sheets[0] as { nodes: NodeV2[]; edges: object[] };
    expect(nodes[2]).toEqual({
      id: 'sum',
      type: 'operation',
      x: 300,
      y: 0,
      operation: 'mul-wide',
      inputCount: 2,
      wrap: true,
    });
    expect(nodes.map(isOpaqueNode)).toEqual([false, false, true, false]);
    expect(edges).toEqual([
      { from: { node: 'a', port: 'output' }, to: { node: 'sum', port: 'input-a' } },
      { from: { node: 'b', port: 'output' }, to: { node: 'sum', port: 'input-b' } },
      { from: { node: 'sum', port: 'output' }, to: { node: 'mon', port: 'input' } },
    ]);
  });

  describe('operation flags', () => {
    const add = { id: 'o', type: 'operation', x: 0, y: 0, operation: 'add' };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];

    it('round-trips a stored list, as written', () => {
      const doc = read(v2Calculator([{ ...add, flags: ['overflow', 'carry'] }]));
      expect(firstNode(doc)).toEqual({ ...add, flags: ['overflow', 'carry'] });
      expect(JSON.parse(serializeDocument(doc))).toMatchObject({
        sheets: [{ nodes: [{ ...add, flags: ['overflow', 'carry'] }] }],
      });
    });

    it('keeps entries it does not know, in their place', () => {
      for (const flags of [['mood', 'carry'], ['mood'], []]) {
        const doc = read(v2Calculator([{ ...add, flags }]));
        expect(firstNode(doc)).toEqual({ ...add, flags });
        expect(JSON.parse(serializeDocument(doc)).sheets[0].nodes).toEqual([{ ...add, flags }]);
      }
    });

    it('refuses a list that is not a list of strings', () => {
      for (const flags of [['carry', 3], 'carry', { carry: true }]) {
        expect(parseDocument(v2Calculator([{ ...add, flags }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });
  });

  describe('operation wrap (fix round 2, F8)', () => {
    const add = { id: 'o', type: 'operation', x: 0, y: 0, operation: 'add' };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];

    it('reads true and writes it back; absent means Grow and writes nothing', () => {
      const wrapped = read(v2Calculator([{ ...add, wrap: true }]));
      expect(firstNode(wrapped)).toEqual({ ...add, wrap: true });
      expect(written(wrapped)).toEqual({ ...add, wrap: true });

      const grow = read(v2Calculator([{ ...add }]));
      expect(firstNode(grow)).toEqual(add);
      expect(written(grow)).toEqual(add);
    });

    it('a stored false reads as Grow and is not written back', () => {
      const storedFalse = read(v2Calculator([{ ...add, wrap: false }]));
      expect(firstNode(storedFalse)).toEqual({ ...add, wrap: false });
      expect(written(storedFalse)).toEqual(add);
    });

    it('a reader drops it on operations other than the six', () => {
      for (const operation of ['mod', 'min', 'max', 'bitwise-and', 'shift-left']) {
        expect(firstNode(read(v2Calculator([{ ...add, operation, wrap: true }])))).toEqual({
          ...add,
          operation,
        });
      }
      // the six keep it
      for (const operation of ['add', 'sub', 'mul', 'div', 'negate', 'absolute']) {
        expect(firstNode(read(v2Calculator([{ ...add, operation, wrap: true }])))).toEqual({
          ...add,
          operation,
          wrap: true,
        });
      }
    });

    it('refuses a wrap that is not a boolean', () => {
      for (const wrap of ['true', 1, {}]) {
        expect(parseDocument(v2Calculator([{ ...add, wrap }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });
  });

  describe('operation amount', () => {
    const shift = { id: 'o', type: 'operation', x: 0, y: 0, operation: 'shift-left' };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];

    it('reads an amount and writes it back; absent means the amount port decides', () => {
      const withAmount = read(v2Calculator([{ ...shift, amount: 3 }]));
      expect(firstNode(withAmount)).toEqual({ ...shift, amount: 3 });
      expect(written(withAmount)).toEqual({ ...shift, amount: 3 });

      const bare = read(v2Calculator([{ ...shift }]));
      expect(firstNode(bare)).toEqual(shift);
      expect(written(bare)).toEqual(shift);
    });

    it('keeps the stored amount as written — a clamp is the compute reading it, not the reader', () => {
      // negative included: `amount: -4` reads non-negative when used, the field itself stays
      for (const amount of [0, 8, 500, -4]) {
        const doc = read(v2Calculator([{ ...shift, amount }]));
        expect(firstNode(doc)).toEqual({ ...shift, amount });
        expect(written(doc)).toEqual({ ...shift, amount });
      }
    });

    it('refuses a fraction and an unsafe integer', () => {
      for (const amount of [1.5, '3', 2 ** 53, {}]) {
        expect(parseDocument(v2Calculator([{ ...shift, amount }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });
  });

  describe('operation targetBits', () => {
    const sext = { id: 'o', type: 'operation', x: 0, y: 0, operation: 'sign-extend' };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];

    it('reads every stored width and writes it back', () => {
      for (const targetBits of [8, 16, 32, 64, 128, 256, 512, 1024]) {
        const doc = read(v2Calculator([{ ...sext, targetBits }]));
        expect(firstNode(doc)).toEqual({ ...sext, targetBits });
        expect(written(doc)).toEqual({ ...sext, targetBits });
      }
    });

    it('absent stays absent: a reader never supplies a default', () => {
      for (const operation of ['sign-extend', 'zero-extend', 'truncate', 'resize']) {
        const doc = read(v2Calculator([{ ...sext, operation }]));
        expect(firstNode(doc)).toEqual({ ...sext, operation });
        expect(written(doc)).toEqual({ ...sext, operation });
      }
    });

    it('refuses a width that is not a stored width, as an invalid intResolution or amount is', () => {
      // 1 is a value width only; 12 and 2048 are no width; a string is not a number
      for (const targetBits of [1, 12, 2048, 0, -8, 16.5, '16', null, {}]) {
        expect(parseDocument(v2Calculator([{ ...sext, targetBits }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });

    it('knows the ten compare, width and sign ids', () => {
      for (const operation of [
        'equals',
        'not-equals',
        'less-than',
        'less-or-equal',
        'sign-extend',
        'zero-extend',
        'truncate',
        'resize',
        'as-signed',
        'as-unsigned',
      ]) {
        const doc = read(v2Calculator([{ ...sext, operation }]));
        expect(isOpaqueNode(firstNode(doc))).toBe(false);
        expect(written(doc)).toEqual({ ...sext, operation });
      }
    });
  });

  describe('the float operations (FLOAT_OPERATION.md, "Format", T2)', () => {
    const fadd = { id: 'o', type: 'operation', x: 0, y: 0, operation: 'float-add' };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];
    const refused = { success: false, error: { code: 'notToolDocument' } };
    const FLOAT_IDS = [
      'float-add',
      'float-sub',
      'float-mul',
      'float-div',
      'float-sqrt',
      'float-fma',
      'float-negate',
      'float-absolute',
      'float-min',
      'float-max',
    ];
    const FORMATS = [
      'e4m3',
      'e5m2',
      'binary16',
      'bfloat16',
      'binary32',
      'binary64',
      'binary128',
      'binary256',
    ];

    it('knows the ten arithmetic ids, on Auto with no field', () => {
      for (const operation of FLOAT_IDS) {
        const doc = read(v2Calculator([{ ...fadd, operation }]));
        expect(isOpaqueNode(firstNode(doc))).toBe(false);
        expect(written(doc)).toEqual({ ...fadd, operation });
      }
    });

    it('reads every format on every float id and writes it back', () => {
      for (const operation of FLOAT_IDS) {
        for (const format of FORMATS) {
          const doc = read(v2Calculator([{ ...fadd, operation, format }]));
          expect(firstNode(doc)).toEqual({ ...fadd, operation, format });
          expect(written(doc)).toEqual({ ...fadd, operation, format });
        }
      }
    });

    it('reads rounding on the six rounding ids and drops it on the four exact ones', () => {
      for (const operation of FLOAT_IDS) {
        const rounds = !['float-negate', 'float-absolute', 'float-min', 'float-max'].includes(
          operation
        );
        for (const rounding of ['toward-zero', 'up', 'down']) {
          const doc = read(v2Calculator([{ ...fadd, operation, rounding }]));
          const expected = rounds ? { ...fadd, operation, rounding } : { ...fadd, operation };
          expect(firstNode(doc)).toEqual(expected);
          expect(written(doc)).toEqual(expected);
        }
      }
    });

    it('nearest-even is the meaning when absent: read, never written', () => {
      const doc = read(v2Calculator([{ ...fadd, rounding: 'nearest-even' }]));
      expect(firstNode(doc)).toEqual({ ...fadd, rounding: 'nearest-even' });
      expect(written(doc)).toEqual(fadd);
    });

    it('drops each float field on the operations it does not apply to', () => {
      // `targetFormat` is FCVT's and `unsigned` FTOI's (T3): dropped on the arithmetic
      const doc = read(v2Calculator([{ ...fadd, targetFormat: 'binary64', unsigned: true }]));
      expect(firstNode(doc)).toEqual(fadd);
      expect(written(doc)).toEqual(fadd);
      // every float field is dropped on an integer operation, an unknown string included
      const add = { ...fadd, operation: 'add' };
      for (const fields of [
        { format: 'binary32' },
        { format: 'fp6' },
        { rounding: 'up' },
        { rounding: 'ties-away' },
        { targetFormat: 'binary80' },
        { unsigned: true },
      ]) {
        const integer = read(v2Calculator([{ ...add, ...fields }]));
        expect(isOpaqueNode(firstNode(integer))).toBe(false);
        expect(firstNode(integer)).toEqual(add);
        expect(written(integer)).toEqual(add);
      }
    });

    it('a format, targetFormat or rounding string this build does not know: opaque, written back byte-equal', () => {
      for (const fields of [
        { format: 'fp6' },
        { format: 'binary80' },
        { format: 'Binary32' },
        { rounding: 'ties-away' },
        { targetFormat: 'fp4' },
        { format: 'binary32', rounding: 'stochastic' },
      ]) {
        const text = JSON.stringify(
          v2Calculator(
            [
              {
                id: 'n',
                type: 'number',
                x: 0,
                y: 0,
                refId: null,
                int: '0x0',
                intResolution: 32,
                signMap: {},
              },
              { ...fadd, ...fields, flags: ['inexact', 'carry', 'mystery'] },
              MON,
            ],
            [
              { from: { node: 'n', port: 'output' }, to: { node: 'o', port: 'input-a' } },
              { from: { node: 'o', port: 'inexact' }, to: { node: 'mon', port: 'input' } },
            ]
          ),
          null,
          2
        );
        const doc = read(text);
        const nodes = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
        expect(nodes.map(isOpaqueNode)).toEqual([false, true, false]);
        expect(hasUnknownKind(nodes[1])).toBe(true);
        expect((doc.sheets[0] as { edges: object[] }).edges).toHaveLength(2);
        expect(serializeDocument(doc)).toBe(text);
      }
    });

    it('a format, targetFormat, rounding or unsigned that is not of its type refuses the document', () => {
      for (const fields of [
        { format: 32 },
        { format: null },
        { format: ['binary32'] },
        { targetFormat: 64 },
        { rounding: 0 },
        { rounding: {} },
        { unsigned: 'yes' },
      ]) {
        expect(parseDocument(v2Calculator([{ ...fadd, ...fields }]))).toEqual(refused);
        // on an integer operation too, as any invalid field (`wrap: 'true'`) is
        expect(parseDocument(v2Calculator([{ ...fadd, operation: 'add', ...fields }]))).toEqual(
          refused
        );
      }
    });

    it('reads the four IEEE flags, writes them in OPERATION_FLAGS order after carry, borrow, overflow', () => {
      const doc = read(
        v2Calculator([
          {
            ...fadd,
            operation: 'float-div',
            flags: ['inexact', 'mystery', 'divide-by-zero', 'overflow', 'underflow', 'invalid'],
          },
        ])
      );
      expect(firstNode(doc)).toMatchObject({
        flags: ['inexact', 'mystery', 'divide-by-zero', 'overflow', 'underflow', 'invalid'],
      });
      // the reader keeps the stored order; the app writes `OPERATION_FLAGS` order (setOperationFlags)
      expect([...OPERATION_FLAGS].slice(3)).toEqual([
        'invalid',
        'divide-by-zero',
        'underflow',
        'inexact',
      ]);
    });

    it('the existing documents read as before: no float field appears on an integer node', () => {
      const doc = read(
        v2Calculator([{ ...fadd, operation: 'add', wrap: true, flags: ['carry', 'overflow'] }])
      );
      expect(Object.keys(firstNode(doc)).sort()).toEqual(
        ['flags', 'id', 'operation', 'type', 'wrap', 'x', 'y'].sort()
      );
    });
  });

  describe('the float compares and conversions (FLOAT_OPERATION.md, "Format", T3)', () => {
    const op = { id: 'o', type: 'operation', x: 0, y: 0 };
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];
    const T3_IDS = [
      'float-equals',
      'float-less-than',
      'float-less-or-equal',
      'float-unordered',
      'int-to-float',
      'float-to-int',
      'float-convert',
    ];
    const FORMATS = [
      'e4m3',
      'e5m2',
      'binary16',
      'bfloat16',
      'binary32',
      'binary64',
      'binary128',
      'binary256',
    ];
    const roundTrip = (node: object) => {
      const doc = read(v2Calculator([node]));
      return { node: firstNode(doc), written: written(doc), opaque: isOpaqueNode(firstNode(doc)) };
    };

    it('knows the seven ids, and reads `format` on each of them', () => {
      for (const operation of T3_IDS) {
        expect(roundTrip({ ...op, operation })).toEqual({
          node: { ...op, operation },
          written: { ...op, operation },
          opaque: false,
        });
        for (const format of FORMATS) {
          const node = { ...op, operation, format };
          expect(roundTrip(node)).toEqual({ node, written: node, opaque: false });
        }
      }
    });

    it('reads `targetFormat` on float-convert only, every format, and drops it elsewhere', () => {
      for (const targetFormat of FORMATS) {
        const fcvt = { ...op, operation: 'float-convert', targetFormat };
        expect(roundTrip(fcvt)).toEqual({ node: fcvt, written: fcvt, opaque: false });
      }
      for (const operation of [
        ...T3_IDS.filter(id => id !== 'float-convert'),
        'float-add',
        'add',
      ]) {
        const dropped = roundTrip({ ...op, operation, targetFormat: 'binary64' });
        expect(dropped.node).toEqual({ ...op, operation });
        expect(dropped.written).toEqual({ ...op, operation });
      }
    });

    it('reads `unsigned` on float-to-int only, writes it only when true, and drops it elsewhere', () => {
      const ftoi = { ...op, operation: 'float-to-int', targetBits: 64, unsigned: true };
      expect(roundTrip(ftoi)).toEqual({ node: ftoi, written: ftoi, opaque: false });
      // false is the meaning when absent: read, never written
      const signed = roundTrip({ ...ftoi, unsigned: false });
      expect(signed.node).toEqual({ ...ftoi, unsigned: false });
      expect(signed.written).toEqual({ ...op, operation: 'float-to-int', targetBits: 64 });
      for (const operation of [...T3_IDS.filter(id => id !== 'float-to-int'), 'float-add', 'add']) {
        const dropped = roundTrip({ ...op, operation, unsigned: true });
        expect(dropped.node).toEqual({ ...op, operation });
        expect(dropped.written).toEqual({ ...op, operation });
      }
    });

    it('`targetBits` keeps its rules on float-to-int: a stored width is read, any other refused', () => {
      for (const targetBits of [8, 16, 32, 64, 128, 256, 512, 1024]) {
        const ftoi = { ...op, operation: 'float-to-int', targetBits };
        expect(roundTrip(ftoi)).toEqual({ node: ftoi, written: ftoi, opaque: false });
      }
      for (const targetBits of [1, 12, '32']) {
        expect(
          parseDocument(v2Calculator([{ ...op, operation: 'float-to-int', targetBits }]))
        ).toEqual({ success: false, error: { code: 'notToolDocument' } });
      }
    });

    it('reads `rounding` on int-to-float and float-convert, and drops it on the compares and float-to-int', () => {
      for (const operation of T3_IDS) {
        const rounds = operation === 'int-to-float' || operation === 'float-convert';
        for (const rounding of ['toward-zero', 'up', 'down']) {
          const node = { ...op, operation, rounding };
          const expected = rounds ? node : { ...op, operation };
          expect(roundTrip(node)).toEqual({ node: expected, written: expected, opaque: false });
        }
      }
    });

    it('an unknown `targetFormat` string on float-convert: opaque, written back byte-equal with its edges', () => {
      for (const targetFormat of ['binary80', 'fp4', 'Binary64']) {
        const text = JSON.stringify(
          v2Calculator(
            [
              {
                id: 'n',
                type: 'number',
                x: 0,
                y: 0,
                refId: null,
                int: '0x3dcccccd',
                intResolution: 32,
                signMap: {},
              },
              { ...op, operation: 'float-convert', targetFormat, flags: ['inexact', 'mystery'] },
              MON,
            ],
            [
              { from: { node: 'n', port: 'output' }, to: { node: 'o', port: 'input-a' } },
              { from: { node: 'o', port: 'output' }, to: { node: 'mon', port: 'input' } },
            ]
          ),
          null,
          2
        );
        const doc = read(text);
        const nodes = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
        expect(nodes.map(isOpaqueNode)).toEqual([false, true, false]);
        expect(hasUnknownKind(nodes[1])).toBe(true);
        expect((doc.sheets[0] as { edges: object[] }).edges).toHaveLength(2);
        expect(serializeDocument(doc)).toBe(text);
      }
    });

    it('an unknown `format` or `rounding` string on the seven ids: opaque, as on the arithmetic', () => {
      for (const operation of T3_IDS) {
        for (const fields of [{ format: 'fp6' }, { rounding: 'ties-away' }]) {
          const doc = read(v2Calculator([{ ...op, operation, ...fields }]));
          expect(isOpaqueNode(firstNode(doc))).toBe(true);
          expect(written(doc)).toEqual({ ...op, operation, ...fields });
        }
      }
    });
  });

  describe('the gates and the composites (GATES.md, "Fixtures")', () => {
    const name = 'edge-cases/v2-gates-composites.words.bineye';
    const nodesOf = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes;

    it('reads every id, `inputCount` and edge, all of them known, and writes them back', () => {
      const input = readFixture(name);
      const doc = read(input);
      const nodes = nodesOf(doc);
      expect(nodes.filter(isOpaqueNode)).toEqual([]);
      for (const node of nodes) expect(hasUnknownKind(node)).toBe(false);
      expect(nodes.filter(n => n.type === 'operation')).toEqual([
        { id: 'g1', type: 'operation', x: 400, y: 0, operation: 'bitwise-nand', inputCount: 3 },
        { id: 'g2', type: 'operation', x: 400, y: 200, operation: 'bitwise-nor', inputCount: 2 },
        { id: 'g3', type: 'operation', x: 400, y: 400, operation: 'bitwise-xnor', inputCount: 2 },
        { id: 'ha', type: 'operation', x: 400, y: 600, operation: 'half-adder' },
        { id: 'fa', type: 'operation', x: 800, y: 600, operation: 'full-adder' },
        { id: 'mux1', type: 'operation', x: 400, y: 900, operation: 'mux', inputCount: 2 },
      ]);
      const edges = (doc.sheets[0] as { edges: object[] }).edges;
      expect(edges).toEqual(
        (JSON.parse(input) as { sheets: [{ edges: object[] }] }).sheets[0].edges
      );
      expect(edges).toHaveLength(21);
      // the composites' edges are ordinary edges naming new port ids (DOCUMENT_V2.md, "Edges")
      expect(edges).toContainEqual({
        from: { node: 'ha', port: 'carry-out' },
        to: { node: 'fa', port: 'carry-in' },
      });
      expect(edges).toContainEqual({
        from: { node: 'on', port: 'output' },
        to: { node: 'mux1', port: 'select' },
      });
      // the writer round-trips them, byte for byte
      expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    });

    it('each gate is known, with or without `inputCount`', () => {
      for (const operation of ['bitwise-nand', 'bitwise-nor', 'bitwise-xnor']) {
        for (const node of [
          { id: 'g', type: 'operation', x: 0, y: 0, operation },
          { id: 'g', type: 'operation', x: 0, y: 0, operation, inputCount: 6 },
        ]) {
          expect(hasUnknownKind(node)).toBe(false);
          const doc = read(v2Calculator([node]));
          expect(isOpaqueNode(nodesOf(doc)[0])).toBe(false);
          expect(nodesOf(doc)[0]).toEqual(node);
        }
      }
    });

    // GATES.md's composites are known ids too, and `mux` carries `inputCount`
    it('each composite is known, with and without `inputCount`', () => {
      for (const operation of ['half-adder', 'full-adder', 'mux']) {
        for (const node of [
          { id: 'c', type: 'operation', x: 0, y: 0, operation },
          { id: 'c', type: 'operation', x: 0, y: 0, operation, inputCount: 2 },
        ]) {
          expect(hasUnknownKind(node)).toBe(false);
          const doc = read(v2Calculator([node]));
          expect(isOpaqueNode(nodesOf(doc)[0])).toBe(false);
          expect(nodesOf(doc)[0]).toEqual(node);
        }
      }
    });
  });

  describe('the Switch and the LED monitor', () => {
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];
    const toggle = { id: 's', type: 'switch', x: 0, y: 0 };
    const led = { id: 'l', type: 'monitor', x: 0, y: 0, monitorType: 'led' };

    it('round-trips byte for byte: both Switch states, every colour, edges included', () => {
      const input = readFixture('edge-cases/v2-switch-led.words.bineye');
      const doc = read(input);
      expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
      const nodes = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
      expect(nodes.filter(isOpaqueNode)).toEqual([]);
      expect(nodes.find(n => n.id === 'on')).toEqual({ ...toggle, id: 'on', on: true });
      expect(nodes.find(n => n.id === 'ledGreen')).not.toHaveProperty('ledColor');
      expect((doc.sheets[0] as { edges: object[] }).edges).toHaveLength(8);
    });

    it('a Switch keeps `on` both ways', () => {
      for (const on of [true, false]) {
        const doc = read(v2Calculator([{ ...toggle, on }]));
        expect(firstNode(doc)).toEqual({ ...toggle, on });
        expect(written(doc)).toEqual({ ...toggle, on });
      }
    });

    it('refuses a Switch without `on`, or with an `on` that is not a boolean', () => {
      for (const node of [
        toggle,
        { ...toggle, on: 'yes' },
        { ...toggle, on: 1 },
        { ...toggle, on: null },
      ]) {
        expect(parseDocument(v2Calculator([node]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });

    it('an LED reads and writes each colour; absent stays absent', () => {
      for (const ledColor of ['green', 'red', 'amber', 'blue']) {
        const doc = read(v2Calculator([{ ...led, ledColor }]));
        expect(firstNode(doc)).toEqual({ ...led, ledColor });
        expect(written(doc)).toEqual({ ...led, ledColor });
      }
      const bare = read(v2Calculator([led]));
      expect(firstNode(bare)).toEqual(led);
      expect(written(bare)).toEqual(led);
    });

    it('keeps a colour it does not know: the LED opens, and is written with it', () => {
      const white = { ...led, ledColor: 'white' };
      const doc = read(v2Calculator([white]));
      expect(isOpaqueNode(firstNode(doc))).toBe(false);
      expect(firstNode(doc)).toEqual(white);
      expect(written(doc)).toEqual(white);
    });

    it('refuses a colour that is not a string, as a non-boolean `signed` is', () => {
      for (const ledColor of [1, true, null, {}]) {
        expect(parseDocument(v2Calculator([{ ...led, ledColor }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });

    it('keeps `ledColor` only on LED monitors', () => {
      const number = { ...led, monitorType: 'number' };
      expect(firstNode(read(v2Calculator([{ ...number, ledColor: 'red' }])))).toEqual(number);
    });
  });

  describe('the Reroute', () => {
    const DOT = { id: 'r', type: 'reroute', x: 10, y: 20 };
    const SWITCH = { id: 's', type: 'switch', x: 0, y: 0, on: true };
    const LED = { id: 'l', type: 'monitor', x: 0, y: 0, monitorType: 'led' };
    const firstNode = (fields: object) => {
      const doc = read(v2Calculator([{ ...DOT, ...fields }]));
      return (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    };

    it('round-trips byte for byte, its wires included, and is a kind this build knows', () => {
      const document = v2Calculator(
        [SWITCH, { ...DOT, angleIn: 270, angleOut: 45 }, LED],
        [
          {
            from: { node: 's', port: 'output' },
            to: { node: 'r', port: 'in' },
            fromTwin: true,
          },
          { from: { node: 'r', port: 'out' }, to: { node: 'l', port: 'input' }, toTwin: true },
        ]
      );
      expect(serializeDocument(read(document))).toBe(JSON.stringify(document, null, 2));
      expect(isOpaqueNode(firstNode({}))).toBe(false);
    });

    it.each([
      [{}, 180, 0],
      [{ angleIn: 90 }, 90, 0],
      [{ angleIn: -90, angleOut: 450 }, 270, 90],
      // Too near each other: the input keeps its direction
      [{ angleIn: 10, angleOut: 30 }, 10, 55],
      [{ angleIn: 10, angleOut: 350 }, 10, 325],
      [{ angleIn: 0, angleOut: 0 }, 0, 45],
      [{ angleIn: 0, angleOut: 315 }, 0, 315],
    ])('directions %j read as %d and %d', (fields, angleIn, angleOut) => {
      expect(firstNode(fields)).toEqual({ ...DOT, angleIn, angleOut });
    });

    it('refuses a direction that is not a number', () => {
      for (const angleIn of ['180', null, {}]) {
        expect(parseDocument(v2Calculator([{ ...DOT, angleIn }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });
  });

  it('a known node type with an unknown subtype round-trips unchanged, edges included (D7)', () => {
    const input = readFixture('edge-cases/v2-unknown-node-subtype.words.bineye');
    const doc = read(input);
    expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    expect(doc.sheets[0]).toMatchObject({
      nodes: [
        { id: 'num' },
        {
          id: 'graph',
          type: 'monitor',
          monitorType: 'graph',
          history: 64,
          style: { line: 'step', color: null },
        },
        // Kept whole: an unknown selector keeps `selections`, which known non-Integer Words
        // selectors drop
        {
          id: 'split',
          type: 'selector',
          selectorType: 'nibbles',
          selections: [{ bits: 4, index: 1 }],
        },
        { id: 'mon', monitorType: 'number' },
      ],
      edges: [
        { from: { node: 'num' }, to: { node: 'graph', port: 'input' } },
        { from: { node: 'num' }, to: { node: 'split', port: 'input' } },
        { from: { node: 'split', port: 'nibble-1' }, to: { node: 'mon' } },
      ],
    });
    const [, graph, split] = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
    expect([isOpaqueNode(graph), isOpaqueNode(split)]).toEqual([true, true]);
  });

  it.each([
    [{ type: 'composer' }, true],
    [{ type: 'converter' }, true],
    [{ type: 'composer', composerType: 'integer-words' }, false],
    [{ type: 'composer', composerType: 'color-rgba' }, false],
    [{ type: 'composer', composerType: 'nibbles' }, true],
    [{ type: 'converter', converterType: 'endianness' }, false],
    [{ type: 'converter', converterType: 'byte-order' }, true],
    [{ type: 'composer', composerType: 42 }, false],
    [{ type: 'monitor' }, false],
    [{ type: 'monitor', monitorType: 'graph' }, true],
    [{ type: 'mapper', mapType: 'float64' }, true],
    [{ type: 'selector', selectorType: 'nibbles' }, true],
    [{ type: 'monitor', monitorType: 'bits' }, false],
    [{ type: 'selector', selectorType: 'bit-range' }, false],
    [{ type: 'operation', operation: 'rol' }, true],
    [{ type: 'operation', operation: 'shift-right-unsigned' }, false],
    // T2: the arithmetic ids are known; the fixture's `mul-wide` is nobody's operation
    [{ type: 'operation', operation: 'add' }, false],
    [{ type: 'operation', operation: 'mul-wide' }, true],
    // T3: the bits ids are known; `rol` above stays unknown, it is a label, never an id
    [{ type: 'operation', operation: 'rotate-left' }, false],
    [{ type: 'operation', operation: 'bit-test' }, false],
    // T4: compare, width and sign are known; their labels (`LT`, `SEXT`) are never ids, and there
    // is no greater-than
    [{ type: 'operation', operation: 'less-or-equal' }, false],
    [{ type: 'operation', operation: 'as-unsigned' }, false],
    [{ type: 'operation', operation: 'SEXT' }, true],
    [{ type: 'operation', operation: 'greater-than' }, true],
    [{ type: 'operation', operation: 42 }, false],
    [{ type: 'operation' }, false],
    [{ type: 'monitor', monitorType: 42 }, false],
    [{ type: 'number' }, false],
  ])('hasUnknownKind(%p) is %p', (node, unknown) => {
    expect(hasUnknownKind(node)).toBe(unknown);
  });

  it.each([3, 99])('version %d is refused as made with a newer BinEye', version => {
    expect(parseDocument({ tool: 'words', version, sheets: 'anything' })).toEqual({
      success: false,
      error: { code: 'newerVersion', version },
    });
  });

  it.each([
    ['hello', 'garbage'],
    ['0x-1', 'a negative hex string (pre-2.0 builds wrote it)'],
    [2 ** 53, 'an unsafe JSON integer'],
    [1.5, 'a fraction'],
  ] as [unknown, string][])('refuses a sheet int %p (%s), naming the sheet', int => {
    const doc = readFixtureJson<{ sheets: Record<string, unknown>[] }>(
      'v2/edge-cases/int-number.words.bineye'
    );
    expect(parseDocument({ ...doc, sheets: [{ ...doc.sheets[0], int }] })).toEqual({
      success: false,
      error: { code: 'invalidValue', sheet: { id: 'intNumber', displayName: 'Number A' } },
    });
  });

  it('refuses a node int that can not be read, naming the sheet and the node', () => {
    expect(parseDocument(v2Calculator([{ ...NUM, int: 'hello' }]))).toEqual({
      success: false,
      error: {
        code: 'invalidValue',
        sheet: { id: 'calc', displayName: 'Calculator A' },
        node: 'num',
      },
    });
  });

  it('reads node ints like sheet ints: decimal, negative, masked', () => {
    const doc = read(
      v2Calculator([
        { ...NUM, id: 'a', int: '-1' },
        { ...NUM, id: 'b', int: 511 },
      ])
    );
    expect(doc.sheets[0]).toMatchObject({
      nodes: [
        { id: 'a', int: 0xffn, signMap: {} },
        { id: 'b', int: 0xffn },
      ],
    });
  });

  it('a Number without a value is not a v2 document; a Number Link drops value fields', () => {
    const { int: _, ...noValue } = NUM;
    expect(parseDocument(v2Calculator([noValue]))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
    expect(read(v2Calculator([{ ...NUM, refId: 'sheetA' }])).sheets[0]).toMatchObject({
      nodes: [{ id: 'num', type: 'number', x: 0, y: 0, refId: 'sheetA' }],
    });
    expect(
      (read(v2Calculator([{ ...NUM, refId: 'sheetA' }])).sheets[0] as { nodes: object[] }).nodes[0]
    ).not.toHaveProperty('int');
  });

  describe('Number formats', () => {
    const firstNode = (doc: DocumentV2) => (doc.sheets[0] as { nodes: NodeV2[] }).nodes[0];
    const written = (doc: DocumentV2) =>
      (JSON.parse(serializeDocument(doc)).sheets[0] as { nodes: object[] }).nodes[0];
    const number = { ...NUM, int: '0x1', signMap: {} };

    it('a Number with `converters` round-trips, in their order, an empty list included', () => {
      for (const converters of [['A16', 'A8', 'A2', 'FLOAT'], ['FLOAT', 'A2'], []]) {
        const doc = read(v2Calculator([{ ...number, converters }]));
        expect(firstNode(doc)).toEqual({ ...number, int: 1n, converters });
        expect(written(doc)).toEqual({ ...number, converters });
      }
    });

    it('a Number without them reads with none and writes none', () => {
      const doc = read(v2Calculator([number]));
      expect(firstNode(doc)).not.toHaveProperty('converters');
      expect(written(doc)).toEqual(number);
    });

    it('a Number Link with `converters` round-trips (fix 1); value fields are still dropped', () => {
      const link = { id: 'num', type: 'number', x: 0, y: 0, refId: 'sheetA' };
      for (const converters of [['A16', 'A2', 'FLOAT'], []]) {
        const doc = read(v2Calculator([{ ...link, converters }]));
        expect(firstNode(doc)).toEqual({ ...link, converters });
        expect(written(doc)).toEqual({ ...link, converters });
      }
      const withValue = read(
        v2Calculator([{ ...link, int: '0x1', intResolution: 8, converters: ['A8'] }])
      );
      expect(firstNode(withValue)).toEqual({ ...link, converters: ['A8'] });
    });

    it('a Number Link without them reads with none and writes none', () => {
      const link = { id: 'num', type: 'number', x: 0, y: 0, refId: 'sheetA' };
      const doc = read(v2Calculator([link]));
      expect(firstNode(doc)).toEqual(link);
      expect(written(doc)).toEqual(link);
    });

    it('keeps a converter it does not know, as written', () => {
      const converters = ['A16', 'B99', 'ascii65', 'custom'];
      const doc = read(v2Calculator([{ ...number, converters }]));
      expect(firstNode(doc)).toMatchObject({ converters });
      expect(written(doc)).toEqual({ ...number, converters });
    });

    it('refuses `converters` that are not a list of strings, as on a monitor', () => {
      for (const converters of ['A16', [16], null, {}]) {
        expect(parseDocument(v2Calculator([{ ...number, converters }]))).toEqual({
          success: false,
          error: { code: 'notToolDocument' },
        });
      }
    });
  });

  describe('the sockets of an edge', () => {
    const NODES = [
      { id: 'n', type: 'number', x: 0, y: 0, refId: 'a' },
      { id: 'm', type: 'monitor', x: 0, y: 200, monitorType: 'number' },
    ];
    const EDGE = { from: { node: 'n', port: 'output' }, to: { node: 'm', port: 'input' } };
    const edgesOf = (document: DocumentV2) =>
      document.sheets.flatMap(sheet => (sheet.type === 'calculator' ? sheet.edges : []));
    const readEdge = (fields: object) =>
      edgesOf(read(v2Calculator(NODES, [{ ...EDGE, ...fields }])));

    it.each([[{}], [{ fromTwin: true }], [{ toTwin: true }], [{ fromTwin: true, toTwin: true }]])(
      '%j reads and is written back, only the true ones',
      fields => {
        expect(readEdge(fields)).toEqual([{ ...EDGE, ...fields }]);
        const document = v2Calculator(NODES, [{ ...EDGE, ...fields }]);
        expect(serializeDocument(read(document))).toBe(JSON.stringify(document, null, 2));
      }
    );

    it.each([[false], [null], ['true'], [1], [0], [{}], [[true]]])(
      'a fromTwin or toTwin of %j reads as absent, the document opens',
      value => {
        const [edge] = readEdge({ fromTwin: value, toTwin: value });
        expect(Object.keys(edge)).toEqual(['from', 'to']);
      }
    );

    it('no existing document gets a field: every edge is read as its two ports', () => {
      for (const name of [...V2_FIXTURES, ...UPGRADED]) {
        for (const edge of edgesOf(read(readFixtureJson(name)))) {
          expect([name, Object.keys(edge)]).toEqual([name, ['from', 'to']]);
        }
      }
    });
  });

  it('selections only exist on Integer Words selectors', () => {
    const selector = { id: 's', type: 'selector', x: 0, y: 0 };
    const doc = read(
      v2Calculator([
        { ...selector, id: 'w', selectorType: 'integer-words' },
        { ...selector, id: 'c', selectorType: 'color-rgba', selections: [{ bits: 8, index: 0 }] },
      ])
    );
    const [words, rgba] = (doc.sheets[0] as { nodes: object[] }).nodes;
    expect(words).toMatchObject({ selections: [] });
    expect(rgba).not.toHaveProperty('selections');
  });

  it('Bit Range ranges round-trip byte for byte: with ranges, without them, past the input', () => {
    const input = readFixture('edge-cases/v2-bit-range.words.bineye');
    const doc = read(input);
    expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    const [, range, old, none] = (doc.sheets[0] as { nodes: object[] }).nodes;
    expect(range).toMatchObject({
      ranges: [
        { id: 'lowByte', start: 0, length: 8 },
        { id: 'bit31', start: 31, length: 1 },
        // Past the 32-bit input: stored as it is (the calculator marks it invalid)
        { id: 'past', start: 24, length: 16 },
      ],
    });
    // A Bit Range selector stored without ranges is held, and written, without them
    expect(old).not.toHaveProperty('ranges');
    expect(none).toMatchObject({ ranges: [] });
    expect((doc.sheets[0] as { edges: object[] }).edges).toHaveLength(4);
  });

  it('ranges only exist on Bit Range selectors', () => {
    const selector = { id: 's', type: 'selector', x: 0, y: 0 };
    const ranges = [{ id: 'r', start: 0, length: 8 }];
    const doc = read(
      v2Calculator([
        { ...selector, id: 'w', selectorType: 'integer-words', ranges },
        { ...selector, id: 'c', selectorType: 'color-rgba', ranges },
        { ...selector, id: 'b', selectorType: 'bit-range', selections: [{ bits: 8, index: 0 }] },
      ])
    );
    const [words, rgba, bitRange] = (doc.sheets[0] as { nodes: object[] }).nodes;
    expect(words).not.toHaveProperty('ranges');
    expect(rgba).not.toHaveProperty('ranges');
    expect(bitRange).not.toHaveProperty('selections');
    expect(bitRange).not.toHaveProperty('ranges');
  });

  it.each([
    [[{ id: 'r', start: -1, length: 8 }], 'a negative start'],
    [[{ id: 'r', start: 0, length: 0 }], 'an empty range'],
    [[{ id: 'r', start: 1000, length: 25 }], 'an end past bit 1023'],
    [[{ id: 'r', start: 0.5, length: 8 }], 'a fraction'],
    [[{ id: 'input', start: 0, length: 8 }], "the input port's id"],
    [
      [
        { id: 'r', start: 0, length: 8 },
        { id: 'r', start: 8, length: 8 },
      ],
      'two ranges with one id',
    ],
  ])('refuses Bit Range ranges %j (%s)', ranges => {
    const node = { id: 'b', type: 'selector', x: 0, y: 0, selectorType: 'bit-range', ranges };
    expect(parseDocument(v2Calculator([node]))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
  });

  it('composers and converters round-trip byte for byte, edges included', () => {
    const input = readFixture('edge-cases/v2-composer-converter.words.bineye');
    const doc = read(input);
    expect(serializeDocument(doc)).toBe(JSON.stringify(JSON.parse(input), null, 2));
    const nodes = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
    const byId = (id: string) => nodes.find(node => node.id === id);
    expect(byId('join')).toEqual({
      id: 'join',
      type: 'composer',
      x: 400,
      y: 0,
      composerType: 'integer-words',
      wordBits: 32,
      wordCount: 2,
    });
    // Stored without its words: held, and written, without them
    expect(byId('joinOld')).not.toHaveProperty('wordBits');
    expect(byId('joinOld')).not.toHaveProperty('wordCount');
    expect(byId('swap')).toMatchObject({ type: 'converter', converterType: 'endianness' });
    expect(nodes.filter(isOpaqueNode)).toEqual([]);
    expect((doc.sheets[0] as { edges: object[] }).edges).toHaveLength(8);
  });

  it('a composer or converter without its subtype field is kept opaque', () => {
    const composer = { id: 'c', type: 'composer', x: 0, y: 0, wordBits: 'any' };
    const converter = { id: 'v', type: 'converter', x: 0, y: 0 };
    const doc = read(v2Calculator([composer, converter]));
    const nodes = (doc.sheets[0] as { nodes: NodeV2[] }).nodes;
    expect(nodes).toEqual([composer, converter]);
    expect(nodes.map(isOpaqueNode)).toEqual([true, true]);
    expect((toDocumentJson(doc).sheets[0] as { nodes: object[] }).nodes).toEqual([
      composer,
      converter,
    ]);
  });

  it.each([
    [{ composerType: 42 }, 'a subtype that is not a string'],
    [{ composerType: null }, 'a null subtype'],
    [{ composerType: 'integer-words', wordBits: 24 }, 'a word size not in the list'],
    [{ composerType: 'integer-words', wordBits: 1024 }, 'a 1024-bit word'],
    [{ composerType: 'integer-words', wordCount: 3 }, 'a word count not in the list'],
    [{ composerType: 'integer-words', wordBits: 512, wordCount: 4 }, 'over 1024 bits'],
    [{ composerType: 'integer-words', wordBits: 256, wordCount: 8 }, 'over 1024 bits'],
    [{ composerType: 'integer-words', wordCount: 8, wordBits: '8' }, 'a word size as a string'],
  ] as [object, string][])('refuses a composer with %j (%s)', fields => {
    const node = { id: 'c', type: 'composer', x: 0, y: 0, ...fields };
    expect(parseDocument(v2Calculator([node]))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
  });

  it('reads 512 × 2 and 128 × 8 words (1024 bits)', () => {
    const node = { id: 'c', type: 'composer', x: 0, y: 0, composerType: 'integer-words' };
    expect(parseDocument(v2Calculator([{ ...node, wordBits: 512, wordCount: 2 }])).success).toBe(
      true
    );
    expect(parseDocument(v2Calculator([{ ...node, wordBits: 128, wordCount: 8 }])).success).toBe(
      true
    );
  });

  it('words only exist on Integer Words composers', () => {
    const doc = read(
      v2Calculator([
        {
          id: 'c',
          type: 'composer',
          x: 0,
          y: 0,
          composerType: 'color-rgba',
          wordBits: 8,
          wordCount: 4,
        },
      ])
    );
    const [rgba] = (doc.sheets[0] as { nodes: object[] }).nodes;
    expect(rgba).toEqual({ id: 'c', type: 'composer', x: 0, y: 0, composerType: 'color-rgba' });
  });

  it('drops edges to missing nodes and keeps the first edge of a receiver port', () => {
    const edge = (from: string, to: string) => ({
      from: { node: from, port: 'output' },
      to: { node: to, port: 'input' },
    });
    const doc = read(
      v2Calculator(
        [NUM, MON, MON2, { ...NUM, id: 'num2' }],
        [edge('num', 'mon'), edge('gone', 'mon2'), edge('num2', 'mon'), edge('num2', 'mon2')]
      )
    );
    expect((doc.sheets[0] as { edges: object[] }).edges).toEqual([
      edge('num', 'mon'),
      edge('num2', 'mon2'),
    ]);
  });

  it('keeps every edge into a port of an unknown node, and writes them back', () => {
    const wire = (from: string, to: string, more = {}) => ({
      from: { node: from, port: 'output' },
      to: { node: to, port: 'input' },
      ...more,
    });
    const nodes = [
      NUM,
      { ...NUM, id: 'num2' },
      MON,
      { id: 'sum', type: 'sum', x: 0, y: 0 },
      { ...MON, id: 'newer', kindVersion: 9 },
    ];
    const kept = [
      wire('num', 'sum', { order: 1 }),
      wire('num2', 'sum', { order: 2 }),
      wire('num2', 'newer'),
      wire('num', 'newer'),
      wire('num', 'mon'),
    ];
    const doc = read(v2Calculator(nodes, [...kept, wire('num2', 'mon'), wire('gone', 'sum')]));
    const written = JSON.parse(serializeDocument(doc)) as { sheets: { edges: object[] }[] };
    expect(written.sheets[0].edges).toEqual(kept);
  });

  it('what a `__proto__` in the file has is not a field of the node', () => {
    const text = JSON.stringify(v2Calculator([{ ...NUM, mark: 0 }], []));
    const doc = read(text.replace('"mark":0', '"__proto__":{"converters":5,"name":7},"mark":0'));
    const [num] = (doc.sheets[0] as { nodes: object[] }).nodes;
    expect(num).not.toHaveProperty('converters');
    expect(num).not.toHaveProperty('name');
    const written = JSON.parse(serializeDocument(doc)) as { sheets: { nodes: object[] }[] };
    expect(written.sheets[0].nodes).toEqual([expect.objectContaining({ id: 'num', mark: 0 })]);
  });

  it('a `__proto__` in the file can’t say a node is of a newer kind', () => {
    const text = JSON.stringify(v2Calculator([{ ...NUM, int: undefined, mark: 0 }], []));
    const newer = text.replace('"mark":0', '"__proto__":{"kindVersion":2},"mark":0');
    expect(newer).not.toBe(text);
    expect(parseDocument(newer)).toEqual(parseDocument(text));
    expect(parseDocument(newer).success).toBe(false);
  });

  it('a v2 number sheet needs its type', () => {
    expect(parseDocument(readFixture('edge-cases/version-2.words.bineye'))).toEqual({
      success: false,
      error: { code: 'notToolDocument' },
    });
  });

  it('writes masked hex for any domain value', () => {
    const doc = read(readFixture('v2/edge-cases/int-number.words.bineye'));
    const sheet = { ...doc.sheets[0], int: -2n } as DocumentV2['sheets'][number];
    expect(toDocumentJson({ ...doc, sheets: [sheet] }).sheets[0]).toMatchObject({
      int: '0xfffffffe',
    });
  });
});

describe('document codec: detection', () => {
  it.each([
    [{ tool: 'words', version: 1 }, 1],
    [{ tool: 'words', version: 2 }, 2],
    [{ tool: 'words', version: 99 }, 99],
    [{ tool: 'colors', version: 1 }, null],
    [{ tool: 'words', version: 0 }, null],
    [{ tool: 'words', version: '2' }, null],
    [{ tool: 'words' }, null],
    [[], null],
    [null, null],
    ['{"tool":"words","version":1}', null],
  ])('detectDocumentVersion(%p) is %p', (json, version) => {
    expect(detectDocumentVersion(json)).toBe(version);
  });
});
