/**
 * An example as its graph: the node with its settings, what is wired to each input, and a monitor
 * on each result. Its drawing (drawn-node.ts) and the document it opens as are made from it.
 */
import type { BitIntResolution } from '@shared/domain/blocks';
import {
  createNumberSheet,
  type CalculatorSheetV2,
  type DocumentV2,
  type Edge,
  type NodeV2,
  type Resolution,
  toDocumentJson,
} from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { layoutGraph, type NodeSize } from '@shared/docs/drawing-layout';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { numberModel } from '@shared/tools/words/node-types/number/model';
import { numberMonitorModel } from '@shared/tools/words/node-types/monitor-number/model';
import { switchModel } from '@shared/tools/words/node-types/switch/model';
import { kindOf, NODE_MODELS } from '@shared/tools/words/node-types/models';
import { KIND_LOOKS } from '../calculator/node-types/kind-looks';
import type { PaletteEntry } from '../calculator/node-types/palette';
import type { NodeKindModel } from '@shared/tools/words/node-types/model-types';
import type { NodeExample, Word } from './examples';

export const NODE_ID = 'node';
const SHEET_ID = 'example';
const NUMBER_SHEET_ID = 'linked';
/** The name of the number sheet an example links */
const NUMBER_SHEET_NAME = 'Number A';

export const sourceId = (port: string) => `in-${port}`;
export const resultId = (port: string) => `out-${port}`;

/** The ports of a node, as its own kind has them */
export function portsOf(node: CalculatorNode): ConnectionPointDefinition[] {
  const kind = kindOf(node);
  // The table's entry is the node's own kind's
  return kind ? (NODE_MODELS[kind] as NodeKindModel).ports(node) : [];
}

/** The bits of a value, as a node or a sheet keeps them */
const patternOf = ({ value, bits }: Word) => BigInt.asUintN(bits, value);

const signMapOf = ({ bits, signed }: Word) => (signed ? { [`0:${bits}`]: true } : {});

/** The formats that show a value as its example gives it */
const formatsOf = ({ float, also }: Word): string[] =>
  float ? ['FLOAT'] : also === 'hex' ? ['A16'] : also === 'binary' ? ['A2'] : [];

/** A Number's width; one bit is a Switch's */
function storedBits(bits: BitIntResolution): Resolution {
  if (bits === 1) throw new Error('a Number has at least 8 bits');
  return bits;
}

const ORIGIN = { x: 0, y: 0 };

/** The node of an example: a new one with the example's settings and the value it holds */
export function exampleNode(
  entry: Pick<PaletteEntry, 'create' | 'numberSheet'>,
  { settings, holds }: NodeExample
): CalculatorNode {
  const node = entry.create(ORIGIN, entry.numberSheet ? NUMBER_SHEET_ID : null);
  let held = {};
  if (holds && node.type === 'switch') held = { on: holds.value === 1n };
  else if (holds && !entry.numberSheet)
    held = {
      int: patternOf(holds),
      intResolution: storedBits(holds.bits),
      signMap: signMapOf(holds),
      converters: formatsOf(holds),
    };
  return { ...node, ...held, ...settings, id: NODE_ID } as CalculatorNode;
}

/** What gives an input its value */
function sourceNode(port: string, name: string, word: Word): CalculatorNode {
  const id = sourceId(port);
  if (word.bits === 1) return { ...switchModel.create(ORIGIN), id, name, on: word.value === 1n };
  return {
    ...numberModel.create(ORIGIN, { refId: null }),
    id,
    name,
    int: patternOf(word),
    intResolution: storedBits(word.bits),
    signMap: signMapOf(word),
    converters: formatsOf(word),
  } as CalculatorNode;
}

export interface ExampleGraph {
  node: CalculatorNode;
  edges: Edge[];
}

export function exampleGraph(node: CalculatorNode, example: NodeExample): ExampleGraph {
  const ports = portsOf(node);
  const wired = (id: string) => {
    const port = ports.find(p => p.id === id);
    if (!port) throw new Error(`the example "${example.id}" has no port "${id}"`);
    return port;
  };
  return {
    node,
    edges: [
      ...Object.keys(example.inputs ?? {}).map(port => ({
        from: {
          node: sourceId(port),
          port: wired(port).dataType === 'mapper' ? 'mapper-a' : 'output',
        },
        to: { node: NODE_ID, port },
      })),
      ...Object.keys(example.results ?? {}).map(port => ({
        from: { node: NODE_ID, port: wired(port).id },
        to: { node: resultId(port), port: 'input' },
      })),
    ],
  };
}

const HEADER = 24;
/** A row of another format under a Number's or a monitor's value */
const FORMAT_ROW = 54;
/** How much wider a Number and a monitor are when the value's bits take two halves of a row */
const WIDE = 154;
const GAP = { x: 90, y: 40 };

/** About what the app's node takes with a value of `bits`; its ports are at their share of its body */
function sizeOf(node: CalculatorNode, bits: number): NodeSize {
  const kind = kindOf(node);
  if (!kind) return { ...ORIGIN, width: 0, height: 0, portY: () => 0 };
  const { width, height } = KIND_LOOKS[kind].minSize;
  const formats = 'converters' in node ? (node.converters?.length ?? 0) : 0;
  const ports = portsOf(node);
  const whole = height + formats * FORMAT_ROW;
  const wide = bits > 16 && (kind === 'number' || kind === 'monitor.number');
  return {
    width: wide ? width + WIDE : width,
    height: whole,
    portY: id => HEADER + (ports.find(p => p.id === id)?.y ?? 0.5) * (whole - HEADER),
  };
}

/** The example as a document of Words: a calculator sheet, and the number sheet it links */
export function exampleDocument(
  title: string,
  { node, edges }: ExampleGraph,
  example: NodeExample,
  nameOf: (port: string, side: 'in' | 'out') => string
): unknown {
  const nodes = [
    ...Object.entries(example.inputs ?? {}).map(([port, word]) =>
      sourceNode(port, nameOf(port, 'in'), word)
    ),
    node,
    ...Object.entries(example.results ?? {}).map(([port, word]) => ({
      ...numberMonitorModel.create(ORIGIN),
      id: resultId(port),
      name: nameOf(port, 'out'),
      signed: word.signed,
      converters: formatsOf(word),
    })),
  ];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const { inputs = {}, results = {}, holds } = example;
  const bitsOf: Readonly<Record<string, number | undefined>> = {
    [NODE_ID]: holds?.bits,
    ...Object.fromEntries(Object.entries(inputs).map(([id, word]) => [sourceId(id), word.bits])),
    ...Object.fromEntries(Object.entries(results).map(([id, word]) => [resultId(id), word.bits])),
  };
  const { places } = layoutGraph(
    [...byId.keys()],
    edges,
    id => sizeOf(byId.get(id) as CalculatorNode, bitsOf[id] ?? 0),
    GAP
  );
  const sheet: CalculatorSheetV2 = {
    id: SHEET_ID,
    displayName: title,
    type: 'calculator',
    zoom: 1,
    pan: { x: 60, y: 60 },
    nodes: nodes.map(n => ({ ...n, ...places.get(n.id) }) as NodeV2),
    edges,
  };
  const linked = 'refId' in node && node.refId !== null && example.holds;
  const document: DocumentV2 = {
    tool: 'words',
    version: 2,
    sheets: [
      sheet,
      ...(linked
        ? [
            {
              ...createNumberSheet(NUMBER_SHEET_ID, NUMBER_SHEET_NAME),
              int: patternOf(linked),
              intResolution: storedBits(linked.bits),
              signMap: signMapOf(linked),
            },
          ]
        : []),
    ],
  };
  return toDocumentJson(document);
}
