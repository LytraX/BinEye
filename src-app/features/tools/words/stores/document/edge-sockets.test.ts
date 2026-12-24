/**
 * The sockets an edge uses stay with it: every action that changes a calculator sheet keeps
 * the sockets of the edges it keeps, and a document, a session and a VS Code text give them back.
 */
import {
  type CalculatorSheetV2,
  type Edge,
  type NodeV2,
  parseDocument,
  serializeDocument,
} from '@shared/format/words';
import { parseSession, serializeSession } from '@shared/format/session';
import { useDocumentStore } from '../document-store';
import * as actions from '@shared/tools/words/edit/calculator-sheet';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';

const at = { x: 0, y: 0 };
const NODES = [
  { id: 'n', type: 'number', ...at, refId: null, int: 1n, intResolution: 8, signMap: {} },
  { id: 'link', type: 'number', ...at, refId: 'sheetA' },
  { id: 'and', type: 'operation', ...at, operation: 'bitwise-and', inputCount: 3 },
  { id: 'add', type: 'operation', ...at, operation: 'add', wrap: true, flags: ['carry'] },
  { id: 'shl', type: 'operation', ...at, operation: 'shift-left', amount: 1 },
  { id: 'trunc', type: 'operation', ...at, operation: 'truncate', targetBits: 8 },
  { id: 'fcvt', type: 'operation', ...at, operation: 'float-convert' },
  { id: 'ftoi', type: 'operation', ...at, operation: 'float-to-int' },
  {
    id: 'w',
    type: 'selector',
    ...at,
    selectorType: 'integer-words',
    selections: [
      { bits: 8, index: 0 },
      { bits: 8, index: 1 },
    ],
  },
  {
    id: 'r',
    type: 'selector',
    ...at,
    selectorType: 'bit-range',
    ranges: [
      { id: 'r1', start: 0, length: 4 },
      { id: 'r2', start: 4, length: 4 },
    ],
  },
  { id: 'c', type: 'composer', ...at, composerType: 'integer-words', wordBits: 8, wordCount: 4 },
  { id: 'm', type: 'monitor', ...at, monitorType: 'number' },
  { id: 'led', type: 'monitor', ...at, monitorType: 'led' },
  { id: 's', type: 'switch', ...at, on: false },
  { id: 'dot', type: 'reroute', ...at, angleIn: 180, angleOut: 0 },
] as NodeV2[];

const edge = (from: string, fromPort: string, to: string, toPort: string, twins: object): Edge => ({
  from: { node: from, port: fromPort },
  to: { node: to, port: toPort },
  ...twins,
});
const both = { fromTwin: true, toTwin: true } as const;
const EDGES: Edge[] = [
  edge('n', 'output', 'and', 'input-a', both),
  edge('link', 'output', 'and', 'input-b', { toTwin: true }),
  edge('s', 'output', 'and', 'input-c', both),
  edge('n', 'output', 'add', 'input-a', { fromTwin: true }),
  edge('add', 'carry', 'led', 'input', both),
  edge('and', 'output', 'shl', 'input-a', both),
  edge('shl', 'output', 'trunc', 'input-a', both),
  edge('trunc', 'output', 'fcvt', 'input-a', both),
  edge('fcvt', 'output', 'ftoi', 'input-a', both),
  edge('ftoi', 'output', 'w', 'input', both),
  edge('w', 'output-8-0', 'c', 'input-0', both),
  edge('w', 'output-8-1', 'c', 'input-3', both),
  edge('n', 'output', 'r', 'input', both),
  edge('r', 'r1', 'c', 'input-1', both),
  edge('r', 'r2', 'c', 'input-2', { fromTwin: true }),
  edge('c', 'output', 'm', 'input', both),
  edge('c', 'output', 'dot', 'in', { fromTwin: true }),
];

const sheet = (): CalculatorSheetV2 => ({
  ...createCalculatorSheet('calc', 'Calculator A'),
  nodes: NODES,
  edges: EDGES,
});

/** One of the selector's two, with other bits */
const BIT_RANGE = { id: 'r1', start: 4, length: 2 };

type Change = (sheet: CalculatorSheetV2) => CalculatorSheetV2;

/** Every action of the sheet's model, and the receivers whose edges it removes */
const CHANGES: Record<
  Exclude<keyof typeof actions, 'connect' | 'addWiredNode' | 'splitEdge' | 'nodesById'>,
  [change: Change, removed?: string[]]
> = {
  addNode: [s => actions.addNode(s, { ...NODES[0], id: 'new' } as NodeV2)],
  setRerouteDirections: [s => actions.setRerouteDirections(s, 'dot', { angleIn: 90 })],
  turnReroute: [s => actions.turnReroute(s, 'dot')],
  turnReroutes: [s => actions.turnReroutes(s, ['dot'])],
  moveNode: [s => actions.moveNode(s, 'and', 50, 60)],
  moveNodes: [
    s =>
      actions.moveNodes(s, [
        { id: 'and', x: 50, y: 60 },
        { id: 'shl', x: 90, y: 60 },
      ]),
  ],
  changeFrames: [
    s =>
      actions.changeFrames(
        s,
        () => [{ id: 'f1', colour: 'c1', x: 0, y: 0, width: 200, height: 100 }],
        [{ id: 'and', x: 50, y: 60 }]
      ),
  ],
  removeNode: [s => actions.removeNode(s, 'shl'), ['shl input-a', 'trunc input-a']],
  removeNodes: [
    s => actions.removeNodes(s, ['shl', 'trunc']),
    ['shl input-a', 'trunc input-a', 'fcvt input-a'],
  ],
  disconnectReceiver: [
    s => actions.disconnectReceiver(s, { node: 'and', port: 'input-b' }),
    ['and input-b'],
  ],
  disconnectPort: [
    s => actions.disconnectPort(s, { node: 'n', port: 'output' }),
    ['and input-a', 'add input-a', 'r input'],
  ],
  setInputCount: [s => actions.setInputCount(s, 'and', 2), ['and input-c']],
  setOperationFlags: [s => actions.setOperationFlags(s, 'add', ['overflow']), ['led input']],
  setOperationWrap: [s => actions.setOperationWrap(s, 'add', false), ['led input']],
  setOperationAmount: [s => actions.setOperationAmount(s, 'shl', 3)],
  setOperationTargetBits: [s => actions.setOperationTargetBits(s, 'trunc', 16)],
  setOperationFormat: [s => actions.setOperationFormat(s, 'fcvt', 'binary32')],
  setOperationRounding: [s => actions.setOperationRounding(s, 'fcvt', 'up')],
  setOperationTargetFormat: [s => actions.setOperationTargetFormat(s, 'fcvt', 'binary16')],
  setOperationUnsigned: [s => actions.setOperationUnsigned(s, 'ftoi', true)],
  toggleSelection: [s => actions.toggleSelection(s, 'w', { bits: 8, index: 1 }), ['c input-3']],
  addBitRange: [s => actions.addBitRange(s, 'r', 'r3')],
  setBitRange: [s => actions.setBitRange(s, 'r', 'r1', { length: 8 })],
  removeBitRange: [s => actions.removeBitRange(s, 'r', 'r2'), ['c input-2']],
  setBitRanges: [s => actions.setBitRanges(s, 'r', [BIT_RANGE]), ['c input-2']],
  setComposerWords: [
    s => actions.setComposerWords(s, 'c', { wordCount: 2 }),
    ['c input-2', 'c input-3'],
  ],
  setNumberNodeValue: [s => actions.setNumberNodeValue(s, 'n', { int: 2n })],
  setNodeName: [s => actions.setNodeName(s, 'n', 'Key')],
  linkNumberNode: [s => actions.linkNumberNode(s, 'link', 'sheetB')],
  unlinkNumberNode: [
    s => actions.unlinkNumberNode(s, 'link', { int: 3n, intResolution: 8, signMap: {} }),
  ],
  setNumberNodeFormats: [s => actions.setNumberNodeFormats(s, 'n', ['A16'])],
  setMonitorFormats: [s => actions.setMonitorFormats(s, 'm', ['A16'])],
  setMonitorSigned: [s => actions.setMonitorSigned(s, 'm', false)],
  setLedMonitorColor: [s => actions.setLedMonitorColor(s, 'led', 'red')],
  setSwitchNodeOn: [s => actions.setSwitchNodeOn(s, 's', true)],
  setViewport: [s => actions.setViewport(s, 2, { x: 1, y: 1 })],
};

describe('the sockets of a calculator sheet’s edges', () => {
  it.each(Object.entries(CHANGES))('%s keeps those of the edges it keeps', (_name, entry) => {
    const [change, removed = []] = entry;
    const before = sheet();
    const after = change(before);
    expect(after).not.toBe(before);
    expect(after.edges).toEqual(
      EDGES.filter(({ to }) => !removed.includes(`${to.node} ${to.port}`))
    );
  });

  it('connect puts a wire on the sockets given, the side ones by default', () => {
    const empty = { ...sheet(), edges: [] };
    const from = { node: 'n', port: 'output' };
    const to = { node: 'and', port: 'input-a' };
    expect(actions.connect(empty, from, to).edges).toEqual([{ from, to }]);
    const twins = actions.connect(empty, from, to, { fromTwin: true, toTwin: true });
    expect(twins.edges).toEqual([{ from, to, fromTwin: true, toTwin: true }]);
    // The same wire on the same sockets changes nothing; on another socket it moves
    expect(actions.connect(twins, from, to, { fromTwin: true, toTwin: true })).toBe(twins);
    expect(actions.connect(twins, from, to, { fromTwin: true }).edges).toEqual([
      { from, to, fromTwin: true },
    ]);
    // Another wire into the port doesn't take the old one's sockets
    const other = { node: 's', port: 'output' };
    expect(actions.connect(twins, other, to).edges).toEqual([{ from: other, to }]);
  });

  it('a Reroute made in a wire and deleted again leaves the wire on its sockets', () => {
    const before = sheet();
    const to = { node: 'shl', port: 'input-a' };
    const reroute = { ...NODES[NODES.length - 1], id: 'new' } as NodeV2;
    const split = actions.splitEdge(before, to, reroute);
    expect(split.edges).toHaveLength(EDGES.length + 1);
    expect(split.edges.filter(e => e.from.node === 'new' || e.to.node === 'new')).toEqual([
      edge('and', 'output', 'new', 'in', { fromTwin: true }),
      edge('new', 'out', 'shl', 'input-a', { toTwin: true }),
    ]);
    const after = actions.removeNode(split, 'new');
    expect(after.nodes).toEqual(before.nodes);
    expect(after.edges).toHaveLength(EDGES.length);
    expect(after.edges).toEqual(expect.arrayContaining(EDGES));
    // No wire there: nothing to split
    expect(actions.splitEdge(before, { node: 'n', port: 'none' }, reroute)).toBe(before);
  });

  it('a node added with its wire has it on the sockets given', () => {
    const wire = { from: { node: 'n', port: 'output' }, to: { node: 'new', port: 'input' } };
    const node = { ...NODES[11], id: 'new' } as NodeV2;
    const after = actions.addWiredNode(sheet(), node, { ...wire, sockets: { toTwin: true } });
    expect(after.nodes.at(-1)).toBe(node);
    expect(after.edges).toEqual([...EDGES, { ...wire, toTwin: true }]);
  });

  it('a document, as the app saves it and VS Code has it, and a session give them back', () => {
    const store = useDocumentStore.getState();
    store.reset();
    store.addSheet(sheet());
    const document = useDocumentStore.getState().getDocument();

    const read = parseDocument(JSON.parse(serializeDocument(document)));
    if (!read.success) throw new Error('not read');
    expect((read.document.sheets[0] as CalculatorSheetV2).edges).toEqual(EDGES);

    const session = parseSession(
      JSON.parse(
        serializeSession({
          document,
          view: { activeSheetId: 'calc', file: null, isUnsaved: false, sheets: {} },
        })
      )
    );
    if (!session.success) throw new Error('not read');
    expect((session.session.document.sheets[0] as CalculatorSheetV2).edges).toEqual(EDGES);
  });
});
