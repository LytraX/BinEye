/** Calculator nodes to measure in the app, and to hold their estimates to what was measured */
import { BitOperations } from '../domain/blocks';
import { serializeDocument, type CalculatorSheetV2 } from '../format/words';
import { createCalculatorSheet, toDocument, type DocumentData } from '../tools/words/edit/sheets';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import { droppedWire } from '@/words/features/calculator/helpers/wire-rules';
import { raisableFlags } from '@/words/features/calculator/node-types/operation/operations';
import { LINK_TYPE, NODE_TYPE_IDS } from '@/words/features/calculator/node-types/type-ids';
import * as calculator from '@/words/stores/document/calculator-sheet';
import { applyWordsEdits } from './words-edits';

export interface NodeCase {
  type: string;
  /** The width of the Number wired into each of its inputs, or a Number's own; 0 for none */
  bits: number;
  params?: Record<string, unknown>;
}

const WIDTHS = [0, 8, 16, 64, 256, 1024];
const FLAGGED = [BitOperations.Add, BitOperations.Sub, BitOperations.Mul, BitOperations.Negate];
const ALL = ['A2', 'A8', 'A10', 'A16', 'A32', 'A64', 'FLOAT'];

/** With other settings than a new node's: those that change its rows */
const OTHERS: NodeCase[] = [
  ...FLAGGED.flatMap(operation => {
    const type = `operation.${operation}`;
    return [
      { type, bits: 64, params: { wrap: true } },
      { type, bits: 8, params: { wrap: true, flags: raisableFlags(operation) } },
    ];
  }),
  { type: 'operation.shift-left', bits: 8, params: { amount: 3, flags: ['carry'] } },
  ...[BitOperations.FloatDiv, BitOperations.FloatToInt, BitOperations.RotateLeft].map(
    operation => ({
      ...{ type: `operation.${operation}`, bits: 64 },
      params: { flags: raisableFlags(operation) },
    })
  ),
  { type: 'operation.float-add', bits: 32, params: { format: 'binary32' } },
  ...[4, 5, 6].flatMap(inputs =>
    ['operation.bitwise-and', 'operation.mux'].map(type => ({ type, bits: 8, params: { inputs } }))
  ),
  { type: 'operation.bitwise-xor', bits: 256, params: { inputs: 6 } },
  ...[0, 8, 64, 1024].flatMap(bits =>
    ['number', 'monitor.number'].flatMap(type =>
      [[], ['A16'], ['A2', 'A16', 'FLOAT'], ALL].map(formats => ({
        ...{ type, bits, params: { formats } },
      }))
    )
  ),
  ...[64, 128, 256, 512, 1024].flatMap(bits =>
    ALL.map(format => ({ type: 'number', bits, params: { formats: [format] } }))
  ),
  ...[4, 9].flatMap(count =>
    [0, 64].map(bits => ({
      type: 'selector.bit-range',
      bits,
      params: {
        ranges: Array.from({ length: count }, (_, i) => ({ id: `r${i}`, start: i * 4, length: 4 })),
      },
    }))
  ),
  ...[8, 64, 256].map(bits => ({
    type: 'selector.integer-words',
    bits,
    params: { words: [0, 1].map(index => ({ bits: bits / 2, index })) },
  })),
  {
    type: 'selector.integer-words',
    bits: 64,
    params: {
      words: [
        { bits: 8, index: 0 },
        { bits: 8, index: 5 },
      ],
    },
  },
  ...[0, 8].map(bits => ({
    type: 'selector.integer-words',
    bits,
    params: { words: [0, 3].map(index => ({ bits: 16, index })) },
  })),
  ...[2, 4, 8].flatMap(wordCount =>
    [0, 8].map(bits => ({ type: 'composer.integer-words', bits, params: { wordCount } }))
  ),
];

/** Every type with a value of each width, then the others */
const ALL_CASES: readonly NodeCase[] = [
  ...NODE_TYPE_IDS.filter(type => type !== LINK_TYPE).flatMap(type =>
    (type === 'switch' || type === 'reroute' ? [0] : WIDTHS).map(bits =>
      // A new one's range has an id of its own each time
      type === 'selector.bit-range'
        ? { type, bits, params: { ranges: [{ id: 'r0', start: 0, length: 8 }] } }
        : { type, bits }
    )
  ),
  ...OTHERS,
];

export const caseName = ({ type, bits, params }: NodeCase): string =>
  `${type} ${bits}${params ? ` ${JSON.stringify(params)}` : ''}`;

export const NODE_CASES: readonly NodeCase[] = [
  ...new Map(ALL_CASES.map(one => [caseName(one), one])).values(),
];

const EMPTY = {
  sheets: { c: createCalculatorSheet('c', 'Calc') },
  sheetOrder: ['c'],
} as unknown as DocumentData;

/** A calculator with the nodes, each wired to a Number of its own, and their ids there */
export function sheetOfCases(cases: readonly NodeCase[]): { data: DocumentData; ids: string[] } {
  const place = (i: number) => ({ x: (i % 12) * 1600, y: Math.floor(i / 12) * 3200 });
  const value = (bits: number) => ({
    ...{ do: 'set_value', value: `0x${'9c'.repeat(bits / 8)}`, bits },
  });
  const { data, reply } = applyWordsEdits(
    EMPTY,
    cases.flatMap(({ type, bits, params = {} }, i) => {
      const isOwn = type === 'number';
      const { x, y } = place(i);
      return [
        { do: 'add_node', type, as: `n${i}`, params, at: { x, y } },
        ...(isOwn && bits ? [{ ...value(bits), node: `n${i}` }] : []),
        ...(!isOwn && bits
          ? [
              { do: 'add_node', type: 'number', as: `s${i}`, at: { x: x - 500, y } },
              { ...value(bits), node: `s${i}` },
            ]
          : []),
      ];
    })
  );
  const idOf = (as: string) => reply.nodes?.[as]?.split('/')[1];
  let sheet = data.sheets.c as CalculatorSheetV2;
  const ids = cases.map((_, i) => idOf(`n${i}`) as string);
  ids.forEach((id, i) => {
    const source = idOf(`s${i}`);
    const nodes = sheet.nodes as CalculatorNode[];
    const node = nodes.find(n => n.id === id) as CalculatorNode;
    if (!source) return;
    for (const { id: port, type } of getNodeConnectionDefinitions(node)) {
      const [from, to] = [
        { node: source, port: 'output' },
        { node: id, port },
      ];
      const sender = type === 'receiver' && droppedWire(nodes, sheet.edges, from, to, null);
      if (sender) sheet = calculator.connect(sheet, sender, to, {});
    }
  });
  return { data: { ...data, sheets: { ...data.sheets, c: sheet } }, ids };
}

/** The document as the app opens it */
export const textOfCases = (cases: readonly NodeCase[]): { text: string; ids: string[] } => {
  const { data, ids } = sheetOfCases(cases);
  return { text: serializeDocument(toDocument(data)), ids };
};
