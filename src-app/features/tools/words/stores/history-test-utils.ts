/**
 * Every action of Words' document store, as a change a test can make: the table the history's
 * tests run, one by one and at random. `satisfies` and `history.test.ts` hold it to the store, so a
 * new action needs a row here.
 */
import type { CalculatorSheetV2, NodeV2 } from '@shared/format/words';
import { useDocumentStore, type DocumentStore } from './document-store';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';

type Action = {
  [K in keyof DocumentStore]-?: DocumentStore[K] extends (...args: never[]) => unknown ? K : never;
}[keyof DocumentStore];

/** One change; `n` varies it: the same `n` twice in a row can change nothing the second time */
type Change = (id: string, n: number) => void;

export interface ActionRow {
  /** The sheets it's for; `document` is the list itself */
  on: 'number' | 'calculator' | 'document';
  change: Change;
}

const doc = () => useDocumentStore.getState();
const calculator = (id: string) => doc().sheets[id] as CalculatorSheetV2;

let made = 0;
/** An id no other sheet or node has */
export const freshId = () => `made-${++made}`;

/** One node of each kind the actions need, and wires between them */
export function calculatorSheet(id: string, name: string, linked: string): CalculatorSheetV2 {
  const at = (x: number, y: number) => ({ x, y });
  return {
    ...createCalculatorSheet(id, name),
    nodes: [
      {
        id: 'value',
        type: 'number',
        refId: null,
        int: 5n,
        intResolution: 8,
        signMap: {},
        ...at(0, 0),
      },
      { id: 'link', type: 'number', refId: linked, ...at(0, 200) },
      {
        id: 'add',
        type: 'operation',
        operation: 'add',
        inputCount: 4,
        wrap: true,
        flags: ['carry'],
        ...at(300, 0),
      },
      { id: 'shift', type: 'operation', operation: 'shift-left', amount: 1, ...at(300, 200) },
      { id: 'resize', type: 'operation', operation: 'resize', targetBits: 16, ...at(300, 400) },
      { id: 'root', type: 'operation', operation: 'float-sqrt', ...at(300, 600) },
      {
        id: 'convert',
        type: 'operation',
        operation: 'float-convert',
        targetFormat: 'binary32',
        ...at(300, 800),
      },
      {
        id: 'toInt',
        type: 'operation',
        operation: 'float-to-int',
        targetBits: 32,
        ...at(300, 1000),
      },
      {
        id: 'words',
        type: 'selector',
        selectorType: 'integer-words',
        selections: [],
        ...at(600, 0),
      },
      {
        id: 'range',
        type: 'selector',
        selectorType: 'bit-range',
        ranges: [{ id: 'low', start: 0, length: 8 }],
        ...at(600, 200),
      },
      { id: 'join', type: 'composer', composerType: 'integer-words', ...at(600, 400) },
      { id: 'monitor', type: 'monitor', monitorType: 'number', ...at(900, 0) },
      { id: 'led', type: 'monitor', monitorType: 'led', ...at(900, 200) },
      { id: 'switch', type: 'switch', on: false, ...at(0, 400) },
      { id: 'dot', type: 'reroute', angleIn: 180, angleOut: 0, ...at(800, 50) },
    ] as NodeV2[],
    edges: [
      { from: { node: 'value', port: 'output' }, to: { node: 'add', port: 'input-a' } },
      { from: { node: 'link', port: 'output' }, to: { node: 'add', port: 'input-b' } },
      { from: { node: 'add', port: 'output' }, to: { node: 'dot', port: 'input' } },
      { from: { node: 'dot', port: 'output' }, to: { node: 'monitor', port: 'input' } },
    ],
  };
}

/** Two calculators and two number sheets, the calculators linked to the first */
export function loadHistorySheets(): void {
  doc().load({
    tool: 'words',
    version: 2,
    sheets: [
      { ...createNumberSheet('na', 'Number A'), int: 0xff00n },
      { ...createNumberSheet('nb', 'Number B'), int: 3n },
      calculatorSheet('ca', 'Calculator A', 'na'),
      calculatorSheet('cb', 'Calculator B', 'na'),
    ],
  });
}

const number = (change: Change): ActionRow => ({ on: 'number', change });
/** A change of one node, when the sheet still has it */
const node = (id: string, change: (sheet: string, node: string, n: number) => void): ActionRow => ({
  on: 'calculator',
  change: (sheet, n) => change(sheet, id, n),
});

const pick = <T>(items: readonly T[], n: number): T => items[n % items.length];

export const ACTIONS = {
  // Loads replace the document: the history starts again with them (sheet-actions.ts)
  load: null,
  reset: null,
  getDocument: null,
  // Looking around isn't an edit
  setViewport: null,

  addSheet: {
    on: 'document',
    change: (_id, n) =>
      n % 2
        ? doc().addSheet(createNumberSheet(freshId(), `Number ${n}`))
        : doc().addSheet(calculatorSheet(freshId(), `Calculator ${n}`, 'na')),
  },
  removeSheet: { on: 'document', change: id => doc().removeSheet(id) },
  renameSheet: { on: 'document', change: (id, n) => doc().renameSheet(id, `Renamed ${n}`) },
  moveSheet: { on: 'document', change: (id, n) => doc().moveSheet(id, n % 4) },

  setNumberValue: number((id, n) => doc().setNumberValue(id, BigInt(n) * 0x1_0000_0001n)),
  setNumberLowBits: number((id, n) => doc().setNumberLowBits(id, BigInt(n), 8)),
  setNumberResolution: number((id, n) =>
    doc().setNumberResolution(id, pick([32, 128, 1024, 8, 64], n))
  ),
  setNumberSigns: number((id, n) => doc().setNumberSigns(id, { '0:8': n % 2 === 1 })),
  setNumberDefinitions: number((id, n) =>
    doc().setNumberDefinitions(id, [{ type: 'color32', bits: 32, visible: n % 2 === 0 }])
  ),
  setNumberDefinitionVisible: number((id, n) =>
    doc().setNumberDefinitionVisible(id, 'integer', 8, n % 2 === 0)
  ),
  setNumberFormats: number((id, n) => doc().setNumberFormats(id, pick([['A2'], [], undefined], n))),
  setNumberWord: number((id, n) => doc().setNumberWord(id, 8, 0, BigInt(n))),
  toggleNumberBit: number((id, n) => doc().toggleNumberBit(id, 8, 0, n % 8)),
  applyNumberWordOperation: number((id, n) =>
    doc().applyNumberWordOperation(id, 8, 0, pick(['bitwise-not', 'shift-left', 'none'], n))
  ),
  setNumberColorPart: number((id, n) => doc().setNumberColorPart(id, 0, 1, n % 256)),
  setNumberColor: number((id, n) =>
    doc().setNumberColor(id, 0, { r: n % 256, g: 2, b: 3, a: 4 }, true)
  ),
  toggleNumberSign: number(id => doc().toggleNumberSign(id, 8, 0)),

  addNode: {
    on: 'calculator',
    change: (id, n) => doc().addNode(id, { id: freshId(), type: 'switch', on: false, x: n, y: n }),
  },
  addWiredNode: {
    on: 'calculator',
    change: (id, n) => {
      const added = freshId();
      doc().addWiredNode(
        id,
        { id: added, type: 'monitor', monitorType: 'number', x: n, y: n },
        { from: { node: 'value', port: 'output' }, to: { node: added, port: 'input' } }
      );
    },
  },
  moveNode: node('add', (sheet, id, n) => doc().moveNode(sheet, id, n * 10, n * 5)),
  moveNodes: {
    on: 'calculator',
    change: (id, n) =>
      doc().moveNodes(
        id,
        calculator(id).nodes.map(node => ({ id: node.id, x: node.x + n * 10, y: node.y + 5 }))
      ),
  },
  changeFrames: {
    on: 'calculator',
    change: (id, n) =>
      doc().changeFrames(
        id,
        frames => [
          ...frames.slice(n % 3 ? 1 : 0),
          { id: freshId(), colour: 'c1', x: n, y: 0, width: 300, height: 200 },
        ],
        calculator(id)
          .nodes.slice(0, 2)
          .map(node => ({ id: node.id, x: node.x + 5, y: node.y }))
      ),
  },
  removeNode: {
    on: 'calculator',
    change: (id, n) => doc().removeNode(id, pick(calculator(id).nodes, n + 1)?.id ?? ''),
  },
  removeNodes: {
    on: 'calculator',
    change: (id, n) =>
      doc().removeNodes(
        id,
        [n, n + 1, n + 3].flatMap(at => pick(calculator(id).nodes, at)?.id ?? [])
      ),
  },
  splitEdge: {
    on: 'calculator',
    change: (id, n) => {
      const to = pick(calculator(id).edges, n)?.to;
      if (to)
        doc().splitEdge(id, to, {
          id: freshId(),
          type: 'reroute',
          angleIn: 180,
          angleOut: 0,
          x: n,
          y: n,
        });
    },
  },
  setRerouteDirections: node('dot', (sheet, id, n) =>
    doc().setRerouteDirections(sheet, id, { angleIn: pick([90, 270], n) })
  ),
  turnReroutes: node('dot', (sheet, id) => doc().turnReroutes(sheet, [id])),
  connect: {
    on: 'calculator',
    change: (id, n) =>
      doc().connect(
        id,
        { node: pick(['value', 'switch', 'shift'], n), port: 'output' },
        { node: 'shift', port: 'input-a' },
        n % 2 ? { toTwin: true } : undefined
      ),
  },
  disconnectReceiver: {
    on: 'calculator',
    change: (id, n) => {
      const to = pick(calculator(id).edges, n)?.to;
      if (to) doc().disconnectReceiver(id, to);
    },
  },
  disconnectPort: {
    on: 'calculator',
    change: id => doc().disconnectPort(id, { node: 'value', port: 'output' }),
  },
  setInputCount: node('add', (sheet, id, n) => doc().setInputCount(sheet, id, 2 + (n % 4))),
  setOperationFlags: node('add', (sheet, id, n) =>
    doc().setOperationFlags(sheet, id, n % 2 ? ['overflow'] : [])
  ),
  setOperationWrap: node('add', (sheet, id, n) => doc().setOperationWrap(sheet, id, n % 2 === 0)),
  setOperationAmount: node('shift', (sheet, id, n) => doc().setOperationAmount(sheet, id, n + 1)),
  setOperationTargetBits: node('resize', (sheet, id, n) =>
    doc().setOperationTargetBits(sheet, id, pick([64, 8, 32], n))
  ),
  setOperationFormat: node('root', (sheet, id, n) =>
    doc().setOperationFormat(sheet, id, pick([null, 'binary16', 'binary64'], n))
  ),
  setOperationRounding: node('root', (sheet, id, n) =>
    doc().setOperationRounding(sheet, id, pick(['nearest-even', 'up', 'down'], n))
  ),
  setOperationTargetFormat: node('convert', (sheet, id, n) =>
    doc().setOperationTargetFormat(sheet, id, pick(['binary32', 'bfloat16', 'binary64'], n))
  ),
  setOperationUnsigned: node('toInt', (sheet, id, n) =>
    doc().setOperationUnsigned(sheet, id, n % 2 === 1)
  ),
  toggleSelection: node('words', (sheet, id, n) =>
    doc().toggleSelection(sheet, id, { bits: 8, index: n % 4 })
  ),
  addBitRange: node('range', (sheet, id) => doc().addBitRange(sheet, id)),
  setBitRange: node('range', (sheet, id, n) =>
    doc().setBitRange(sheet, id, 'low', { start: n % 32 })
  ),
  removeBitRange: node('range', (sheet, id) => doc().removeBitRange(sheet, id, 'low')),
  setComposerWords: node('join', (sheet, id, n) =>
    doc().setComposerWords(sheet, id, { wordCount: pick([2, 4, 8], n) })
  ),
  setNodeName: node('value', (sheet, id, n) =>
    doc().setNodeName(sheet, id, pick([undefined, 'Key', 'Other key'], n))
  ),
  setNumberNodeValue: node('value', (sheet, id, n) =>
    doc().setNumberNodeValue(sheet, id, { int: BigInt(n) })
  ),
  linkNumberNode: node('value', (sheet, id, n) =>
    doc().linkNumberNode(sheet, id, pick(['na', 'nb'], n))
  ),
  unlinkNumberNode: node('link', (sheet, id, n) =>
    doc().unlinkNumberNode(sheet, id, { int: BigInt(n), intResolution: 8, signMap: {} })
  ),
  setNumberNodeFormats: node('value', (sheet, id, n) =>
    doc().setNumberNodeFormats(sheet, id, pick([['HEX'], ['A2']], n))
  ),
  setMonitorFormats: node('monitor', (sheet, id, n) =>
    doc().setMonitorFormats(sheet, id, pick([['HEX'], ['A2']], n))
  ),
  setMonitorSigned: node('monitor', (sheet, id, n) =>
    doc().setMonitorSigned(sheet, id, n % 2 === 0)
  ),
  setLedMonitorColor: node('led', (sheet, id, n) =>
    doc().setLedMonitorColor(sheet, id, pick(['green', 'red', 'blue'], n))
  ),
  setSwitchNodeOn: node('switch', (sheet, id, n) => doc().setSwitchNodeOn(sheet, id, n % 2 === 1)),
} as const satisfies Record<Action, ActionRow | null>;
