/**
 * The sizes Words' nodes are drawn with, before they are: for a place beside them, and for what
 * lies over what. From the nodes' own layout: a header, the rows their kind has, and a value whose
 * lines grow with its width. `node-sizes.test.ts` holds them to sizes measured in the app
 */
import type { Edge } from '@shared/domain/edges';
import { BitOperations, type BitOperation } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { computeNodeValues, getNodeValue, type PortValues } from '../hooks/use-node-values';
import { kindOf, type NodeKind } from './models';
import type { NumberReferences } from './types';

export interface NodeSize {
  width: number;
  height: number;
}

/** The stored widths, the steps a value's text grows in */
const WIDTHS = [8, 16, 32, 64, 128, 256, 512, 1024] as const;
/** What a value's decimal lines add to a node's height, at each width */
const VALUE_LINES = [0, 0, 0, 4, 33, 98, 228, 489];
/** The same for an adder, which has a line of its inputs too */
const ADDER_LINES = [0, 0, 0, 4, 40, 122, 286, 616];
/** A row of bits is 16 px high and holds 32 of them, from 128 bits on two pixels a bit */
const BITS_HEIGHTS = [158, 158, 158, 164, 324, 580, 1092, 2116];
const BITS_WIDTHS = [360, 383, 383, 383, 511, 511, 511, 511];
const LED_WIDTHS = [202, 202, 202, 204, 324, 578, 1107, 2104];
const WORDS_HEIGHTS = [188, 188, 238, 288, 338, 412, 534, 752];
const ENDIAN_HEIGHTS = [92, 92, 92, 92, 128, 200, 344, 632];
const MONITOR_HEIGHTS = [275, 266, 266, 289, 354, 500, 821, 1426];

const at = (by: readonly number[], bits: number): number => {
  const step = WIDTHS.findIndex(width => bits <= width);
  return by[step < 0 ? by.length - 1 : step];
};

/** An operation's height without the lines of its value: its rows of options are under it */
const PLAIN = 146;
const OPERATION_HEIGHTS: Partial<Record<BitOperation, number>> = {
  [BitOperations.ShiftLeft]: 205,
  [BitOperations.ShiftRight]: 205,
  [BitOperations.ShiftRightUnsigned]: 205,
  [BitOperations.RotateLeft]: 205,
  [BitOperations.RotateRight]: 205,
  [BitOperations.Add]: 172,
  [BitOperations.Sub]: 172,
  [BitOperations.Mul]: 172,
  [BitOperations.Div]: 172,
  [BitOperations.Negate]: 172,
  [BitOperations.Absolute]: 172,
  [BitOperations.BitTest]: 183,
  [BitOperations.SignExtend]: 192,
  [BitOperations.ZeroExtend]: 192,
  [BitOperations.Truncate]: 192,
  [BitOperations.Resize]: 192,
  [BitOperations.HalfAdder]: 192,
  [BitOperations.FullAdder]: 192,
  [BitOperations.FloatAdd]: 322,
  [BitOperations.FloatSub]: 322,
  [BitOperations.FloatMul]: 322,
  [BitOperations.FloatDiv]: 344,
  [BitOperations.FloatSqrt]: 278,
  [BitOperations.FloatFma]: 322,
  [BitOperations.FloatNegate]: 192,
  [BitOperations.FloatAbsolute]: 192,
  [BitOperations.FloatMin]: 214,
  [BitOperations.FloatMax]: 214,
  [BitOperations.FloatEquals]: 214,
  [BitOperations.FloatLessThan]: 214,
  [BitOperations.FloatLessOrEqual]: 214,
  [BitOperations.FloatUnordered]: 214,
  [BitOperations.IntToFloat]: 278,
  [BitOperations.FloatToInt]: 300,
  [BitOperations.FloatConvert]: 364,
};
/** DIV's remainder, under its value */
const REMAINDER = 46;

function operationSize(operation: BitOperation, bits: number, isFloat: boolean): NodeSize {
  const height = OPERATION_HEIGHTS[operation] ?? PLAIN;
  const isAdder = operation === BitOperations.HalfAdder || operation === BitOperations.FullAdder;
  const lines = isFloat ? 1 : at(isAdder ? ADDER_LINES : VALUE_LINES, bits);
  const remainder = bits && operation === BitOperations.Div ? REMAINDER : 0;
  return { width: bits >= 32 ? 394 : 360, height: height + lines + remainder };
}

/** By the widest value on the node's ports; 0 where none is */
const KIND_SIZES: Record<Exclude<NodeKind, 'operation'>, (bits: number) => NodeSize> = {
  number: bits => ({ width: bits < 32 ? 200 : 354, height: 149 + at(VALUE_LINES, bits) + 6 }),
  'mapper.bits': bits => ({ width: at(BITS_WIDTHS, bits), height: at(BITS_HEIGHTS, bits) }),
  'mapper.color32': () => ({ width: 384, height: 375 }),
  'selector.integer-words': bits =>
    bits
      ? { width: bits < 256 ? 322 : 422, height: at(WORDS_HEIGHTS, bits) }
      : { width: 280, height: 84 },
  'selector.color-rgba': () => ({ width: 200, height: 249 }),
  'selector.bit-range': () => ({ width: 280, height: 176 }),
  'composer.integer-words': () => ({ width: 300, height: 141 }),
  'composer.color-rgba': () => ({ width: 210, height: 283 }),
  'converter.endianness': bits => ({ width: 240, height: at(ENDIAN_HEIGHTS, bits) }),
  'monitor.number': bits =>
    bits
      ? { width: bits < 32 ? 202 : 346, height: at(MONITOR_HEIGHTS, bits) }
      : { width: 202, height: 108 },
  'monitor.color': bits => (bits < 32 ? { width: 202, height: 108 } : { width: 376, height: 247 }),
  'monitor.bits': bits => (bits ? KIND_SIZES['mapper.bits'](bits) : { width: 202, height: 108 }),
  'monitor.led': bits => ({ width: at(LED_WIDTHS, bits), height: 171 }),
  switch: () => ({ width: 200, height: 86 }),
  reroute: () => ({ width: 32, height: 32 }),
};

/** The width of the value that decides how large a node is drawn, and 0 without one */
function shownBits(node: CalculatorNode, ports: PortValues | undefined): number {
  if (node.type === 'operation') return getNodeValue(node, ports)?.bits ?? 0;
  return Math.max(0, ...[...(ports?.values() ?? [])].map(value => value?.bits ?? 0));
}

export interface SizedNode extends NodeSize {
  /** What the size depends on besides the node itself */
  bits: number;
}

/** The sizes of a sheet's nodes, by their ids */
export function estimatedSizes(
  nodes: CalculatorNode[],
  edges: Edge[],
  references: NumberReferences
): Map<string, SizedNode> {
  const { ports } = computeNodeValues(nodes, edges, references);
  return new Map(
    nodes.map(node => {
      const kind = kindOf(node);
      const bits = shownBits(node, ports.get(node.id));
      if (kind !== 'operation')
        // One this version doesn't know is a title and a line
        return [
          node.id,
          { bits, ...(kind ? KIND_SIZES[kind](bits) : { width: 360, height: PLAIN }) },
        ];
      const { operation } = node as { operation: BitOperation };
      const isFloat = !!getNodeValue(node, ports.get(node.id))?.float;
      return [node.id, { bits, ...operationSize(operation, bits, isFloat) }];
    })
  );
}
