/**
 * What a later BinEye adds to a document is written back as it was read: the fields this build
 * doesn't know, and the nodes of a newer version of their kind. What this build knows and leaves out
 * on purpose stays left out. Spec: docs/en/architecture/formats/DOCUMENT_V2.md ("Unknown fields").
 */
import {
  isOpaqueNode,
  KNOWN_NODE_TYPES,
  NODE_SUBTYPES,
  parseDocument,
  serializeDocument,
  type CalculatorSheetV2,
} from './index';
import { parseSession, serializeSession } from '../session';
import { listFixtures, readFixture } from '../test-utils';

type Fields = Record<string, unknown>;

/** Of every type of value, with names this build uses elsewhere */
const LATER = {
  frames: [{ id: 'f1', title: 'Key', nodes: ['a'] }],
  width: 12,
  extra: { extra: null },
  selected: false,
  note: 'α',
};

const at = { x: 1, y: 2 };
const value = { refId: null, int: '0xf0', intResolution: 8, signMap: { '0:8': true } };

/** A node of each kind, with every field it can have */
const NODES: Record<string, Fields> = {
  number: { type: 'number', ...at, ...value, converters: ['A16'], name: 'Key' },
  link: { type: 'number', ...at, refId: 'na', converters: ['A2'], name: 'Link' },
  operation: {
    type: 'operation',
    ...at,
    operation: 'add',
    inputCount: 2,
    flags: ['carry'],
    wrap: true,
    amount: 1,
    targetBits: 32,
  },
  float: {
    type: 'operation',
    ...at,
    operation: 'float-convert',
    format: 'binary16',
    targetFormat: 'binary32',
    rounding: 'up',
  },
  toInt: { type: 'operation', ...at, operation: 'float-to-int', targetBits: 8, unsigned: true },
  mapperBits: { type: 'mapper', ...at, mapType: 'bits' },
  mapperColor: { type: 'mapper', ...at, mapType: 'color32' },
  words: {
    type: 'selector',
    ...at,
    selectorType: 'integer-words',
    selections: [{ bits: 8, index: 0 }],
  },
  channels: { type: 'selector', ...at, selectorType: 'color-rgba' },
  range: {
    type: 'selector',
    ...at,
    selectorType: 'bit-range',
    ranges: [{ id: 'low', start: 0, length: 4 }],
  },
  join: { type: 'composer', ...at, composerType: 'integer-words', wordBits: 8, wordCount: 4 },
  color: { type: 'composer', ...at, composerType: 'color-rgba' },
  endianness: { type: 'converter', ...at, converterType: 'endianness' },
  monitorNumber: {
    type: 'monitor',
    ...at,
    monitorType: 'number',
    converters: ['A16'],
    signed: false,
  },
  monitorColor: { type: 'monitor', ...at, monitorType: 'color' },
  monitorBits: { type: 'monitor', ...at, monitorType: 'bits' },
  led: { type: 'monitor', ...at, monitorType: 'led', ledColor: 'red' },
  switch: { type: 'switch', ...at, on: true },
  reroute: { type: 'reroute', ...at, angleIn: 180, angleOut: 90 },
};
const nodes = Object.entries(NODES).map(([id, node]) => ({ id, ...node }));

const NUMBER_SHEET = {
  id: 'na',
  displayName: 'Number A',
  type: 'number',
  int: '0x1',
  intResolution: 8,
  signMap: {},
  numberDefinitions: [
    { type: 'integer', bits: 8, visible: true },
    { type: 'color32', bits: 32, visible: true },
  ],
  converters: ['A2'],
};
const WIRE = {
  from: { node: 'number', port: 'output' },
  to: { node: 'reroute', port: 'in' },
  fromTwin: true,
};

const calculator = (more: Fields = {}) => ({
  id: 'ca',
  displayName: 'Calculator A',
  type: 'calculator',
  zoom: 1,
  pan: { x: 0, y: 0 },
  nodes,
  edges: [WIRE],
  ...more,
});
const documentOf = (sheets: Fields[], more: Fields = {}) => ({
  tool: 'words',
  version: 2,
  sheets,
  ...more,
});

function read(json: unknown) {
  const result = parseDocument(JSON.stringify(json));
  if (!result.success) throw new Error(JSON.stringify(result.error));
  return result.document;
}
/** The file's JSON after an open and a save */
const saved = (json: unknown) => JSON.parse(serializeDocument(read(json))) as { sheets: Fields[] };
const savedNode = (node: Fields) =>
  (
    saved(documentOf([calculator({ nodes: [{ id: 'n', ...node }], edges: [] })])).sheets[0]
      .nodes as Fields[]
  )[0];

/** Every object of a document has something of a later build */
const EVERYWHERE = documentOf(
  [
    { ...NUMBER_SHEET, ...LATER },
    calculator({
      nodes: nodes.map(node => ({ ...node, ...LATER, kindVersion: 1 })),
      edges: [{ ...WIRE, ...LATER }],
      ...LATER,
    }),
  ],
  LATER
);

describe('the fields this build does not know', () => {
  it('has a node of each kind here', () => {
    const kinds = new Set(nodes.map(node => (node as Fields).type));
    expect([...kinds].sort()).toEqual([...KNOWN_NODE_TYPES].sort());
    for (const [type, { field, known }] of Object.entries(NODE_SUBTYPES)) {
      if (type === 'operation') continue;
      const here = nodes.filter(node => (node as Fields).type === type);
      expect(here.map(node => (node as Fields)[field]).sort()).toEqual([...known].sort());
    }
  });

  it('are written back after the known ones, byte for byte', () => {
    expect(serializeDocument(read(EVERYWHERE))).toBe(JSON.stringify(EVERYWHERE, null, 2));
  });

  it('come after the known ones wherever the file had them', () => {
    const first = documentOf([{ ...LATER, ...NUMBER_SHEET }]);
    expect(serializeDocument(read(first))).toBe(
      JSON.stringify(documentOf([{ ...NUMBER_SHEET, ...LATER }]), null, 2)
    );
  });

  it('are one object of each thing in memory, and absent without any', () => {
    const document = read(EVERYWHERE);
    const sheet = document.sheets[1] as CalculatorSheetV2;
    for (const thing of [document, ...document.sheets, ...sheet.edges])
      expect(thing.extra).toEqual(LATER);
    for (const node of sheet.nodes) {
      expect(isOpaqueNode(node)).toBe(false);
      expect(node.extra).toEqual({ ...LATER, kindVersion: 1 });
    }
    expect(JSON.stringify(saved(documentOf([NUMBER_SHEET, calculator()])))).not.toContain('extra');
  });

  it('go through the session too', () => {
    const view = { activeSheetId: null, file: null, isUnsaved: false, sheets: {} };
    const session = parseSession(serializeSession({ document: read(EVERYWHERE), view }));
    if (!session.success) throw new Error('not read');
    expect(serializeDocument(session.session.document)).toBe(JSON.stringify(EVERYWHERE, null, 2));
  });
});

describe('the fields this build leaves out on purpose', () => {
  const selections = [{ bits: 8, index: 0 }];
  const ranges = [{ id: 'low', start: 0, length: 8 }];
  it.each<[string, keyof typeof NODES, Fields]>([
    ['a value on a Number Link', 'link', { int: '0x1', intResolution: 8, signMap: {} }],
    ['wrap on an operation without it', 'float', { wrap: true }],
    ['wrap that is off', 'toInt', { wrap: false }],
    ['the float fields on another operation', 'operation', { format: 'e4m3', rounding: 'up' }],
    ['a target format on another operation', 'toInt', { targetFormat: 'binary16' }],
    ['rounding on an operation that has none', 'toInt', { rounding: 'down' }],
    ['unsigned on another operation', 'float', { unsigned: true }],
    ['selections on the colour selector', 'channels', { selections }],
    ['selections on the Bit Range selector', 'range', { selections }],
    ['ranges on the Integer Words selector', 'words', { ranges }],
    ['ranges on the colour selector', 'channels', { ranges }],
    ['words on the colour composer', 'color', { wordBits: 8, wordCount: 2 }],
    ['a light’s colour on another monitor', 'monitorBits', { ledColor: 'red' }],
    ['a name that is not a text', 'switch', { name: 7 }],
  ])('%s', (_what, kind, dropped) => {
    const node = { ...NODES[kind], ...dropped };
    expect(savedNode({ ...node, later: 1 })).toEqual({ id: 'n', ...NODES[kind], later: 1 });
  });

  it('a rounding and a sign that are the usual ones', () => {
    const { rounding: _up, ...float } = NODES.float;
    expect(savedNode({ ...float, rounding: 'nearest-even' })).toEqual({ id: 'n', ...float });
    const { unsigned: _on, ...toInt } = NODES.toInt;
    expect(savedNode({ ...toInt, unsigned: false })).toEqual({ id: 'n', ...toInt });
  });

  it('a socket that is not `true`', () => {
    const { fromTwin: _twin, ...wire } = WIRE;
    const edges = [{ ...wire, fromTwin: false, toTwin: 'yes', later: 1 }];
    expect(saved(documentOf([calculator({ edges })])).sheets[0].edges).toEqual([
      { ...wire, later: 1 },
    ]);
  });

  it('fields inside a row, a selection, a range, the pan or a port', () => {
    const later = { later: 1 };
    const sheets = [
      {
        ...NUMBER_SHEET,
        numberDefinitions: NUMBER_SHEET.numberDefinitions.map(row => ({ ...row, ...later })),
      },
      calculator({
        pan: { x: 0, y: 0, ...later },
        nodes: nodes.map(node => ({
          ...node,
          ...('selections' in node ? { selections: [{ bits: 8, index: 0, ...later }] } : {}),
          ...('ranges' in node ? { ranges: [{ id: 'low', start: 0, length: 4, ...later }] } : {}),
        })),
        edges: [{ ...WIRE, from: { ...WIRE.from, ...later }, to: { ...WIRE.to, ...later } }],
      }),
    ];
    expect(saved(documentOf(sheets))).toEqual(documentOf([NUMBER_SHEET, calculator()]));
  });
});

describe('a newer version of a known kind', () => {
  it.each(Object.keys(NODES))('%s: kept whole, fields in their order', kind => {
    for (const kindVersion of [2, 0, '1', null]) {
      // A field this build would refuse or drop means something else there
      const node = { id: 'n', kindVersion, ...NODES[kind], name: 3, flags: 7, int: 'soon' };
      const sheet = calculator({ nodes: [node], edges: [] });
      const document = read(documentOf([sheet]));
      expect(isOpaqueNode((document.sheets[0] as CalculatorSheetV2).nodes[0])).toBe(true);
      expect(serializeDocument(document)).toBe(JSON.stringify(documentOf([sheet]), null, 2));
    }
  });
});

describe('the documents there are', () => {
  const folders = ['v2/1.5.4', 'v2/extension-template', 'v2/feature-calculator', 'v2/edge-cases'];
  const current = [
    ...folders.flatMap(folder => listFixtures(folder).map(name => `${folder}/${name}`)),
    ...listFixtures('export').map(name => `export/${name}`),
  ].filter(name => name.endsWith('.words.bineye'));

  it.each(current)('%s is written as it is, with nothing unknown', name => {
    const document = read(JSON.parse(readFixture(name)));
    expect(JSON.parse(serializeDocument(document))).toEqual(JSON.parse(readFixture(name)));
    const things = document.sheets.flatMap((sheet): object[] =>
      sheet.type === 'calculator'
        ? [sheet, ...sheet.edges, ...sheet.nodes.filter(node => !isOpaqueNode(node))]
        : [sheet]
    );
    for (const thing of [document, ...things]) expect(thing).not.toHaveProperty('extra');
  });
});
