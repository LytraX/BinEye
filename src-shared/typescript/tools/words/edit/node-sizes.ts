/**
 * The sizes Words' nodes are drawn with, before they are: for a place beside them, and for what
 * lies over what. From the nodes' own layout: a header, the rows their kind has, and a value whose
 * lines grow with its width. `node-sizes.test.ts` holds them to sizes measured in the app
 */
import type { Edge } from '@shared/domain/edges';
import { BitOperations, type BitOperation } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { computeNodeValues, getNodeValue, type PortValues } from '@shared/tools/words/node-values';
import { composerWords } from '@shared/tools/words/node-types/composer-integer-words/words';
import { kindOf, type NodeKind, type NodeOfKind } from '@shared/tools/words/node-types/models';
import { NUMBER_MONITOR_DEFAULT_CONVERTERS } from '@shared/tools/words/node-types/monitor-number/model';
import type { OperationNode } from '@shared/tools/words/node-types/operation/model';
import {
  isWrappingOperation,
  raisableFlags,
} from '@shared/tools/words/node-types/operation/operations';
import { bitRanges } from '@shared/tools/words/node-types/selector-bit-range/model';
import {
  sortedSelections,
  type Selection,
} from '@shared/tools/words/node-types/selector-integer-words/ports';
import {
  getWordsSectionCanvasHeight,
  wordDotsLayout,
  wordSections,
} from '@shared/tools/words/node-types/selector-integer-words/word-layout';
import type { NumberReferences } from '@shared/tools/words/node-types/model-types';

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
const ENDIAN_HEIGHTS = [92, 92, 92, 92, 128, 200, 344, 632];
/** What a Number's or a monitor's row in each format adds, its text in as many lines as it needs */
const FORMAT_ROWS: Record<string, readonly number[]> = {
  A2: [55, 55, 57, 60, 95, 147, 268, 492],
  A8: [55, 55, 55, 55, 61, 78, 112, 181],
  A10: [55, 55, 55, 55, 61, 78, 112, 181],
  A16: [55, 55, 55, 55, 55, 61, 95, 146],
  A32: [55, 55, 55, 55, 55, 61, 78, 129],
  A64: [55, 55, 55, 55, 55, 61, 78, 112],
  // A Number has no row past the widest format there is
  FLOAT: [55, 55, 55, 55, 61, 78, 0, 0],
};

const at = (by: readonly number[], bits: number): number => {
  const step = WIDTHS.findIndex(width => bits <= width);
  return by[step < 0 ? by.length - 1 : step];
};

/** A Bit Range selector's row for each range */
export const RANGE_ROW = 38;

/**
 * An Integer Words selector's height, and how far down it each selected word's dot is, by the
 * word's port: its sections' own layout (word-layout.ts), between what its stylesheet puts around them
 */
export function wordsLayout(
  bits: number,
  selected: readonly Selection[]
): { height: number; dots: Map<string, number> } {
  const dots = new Map<string, number>();
  const sections = bits ? wordSections(bits) : [];
  const laid = wordDotsLayout(sections, sortedSelections(selected));
  const put = (top: number, list: { key: string; y: number }[]) =>
    list.forEach(({ key, y }) => dots.set(`output-${key}`, top + y));
  // Under the header, the line of the word the pointer is over, with the gap after it
  let top = bits ? 25 + 36 : 83;
  for (const section of sections) {
    const own = laid.sections.get(section.wordSize);
    top += 22 + (own?.marginTop ?? 0);
    put(top, own?.dots ?? []);
    top += getWordsSectionCanvasHeight(section) + (own?.marginBottom ?? 0) + 4;
  }
  put(top, laid.hidden);
  top += laid.hiddenHeight;
  return { height: bits ? top - (laid.hidden.length ? 0 : 4) + 31 : top + 1, dots };
}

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

/** A monitor keeps its FLOAT row for a value too wide for one */
const MONITOR_NO_FLOAT = 55;
/** A row of a wrapping operation's options, one for each flag it can raise */
export const FLAG_ROW = 22;
/** A multiplexer's six ports need more than a value's room */
const MUX_FULL = 24;

function optionRows({ operation, wrap, inputCount }: OperationNode): number {
  if (operation === BitOperations.Mux) return (inputCount ?? 0) >= 6 ? MUX_FULL : 0;
  return isWrappingOperation(operation) && wrap ? raisableFlags(operation).length * FLAG_ROW : 0;
}

function operationSize(node: OperationNode, bits: number, isFloat: boolean): NodeSize {
  const { operation } = node;
  const height = OPERATION_HEIGHTS[operation] ?? PLAIN;
  const isAdder = operation === BitOperations.HalfAdder || operation === BitOperations.FullAdder;
  const lines = isFloat ? 1 : at(isAdder ? ADDER_LINES : VALUE_LINES, bits);
  const remainder = bits && operation === BitOperations.Div ? REMAINDER : 0;
  return { width: bits >= 32 ? 394 : 360, height: height + lines + remainder + optionRows(node) };
}

const bitsSize = (bits: number): NodeSize => ({
  width: at(BITS_WIDTHS, bits),
  height: at(BITS_HEIGHTS, bits),
});

const formatRows = (formats: readonly string[], bits: number): number =>
  formats.reduce((sum, format) => sum + at(FORMAT_ROWS[format] ?? FORMAT_ROWS.A2, bits), 0);

const valueRows = (bits: number) => at(VALUE_LINES, bits) + 6;

type Sizer<K extends NodeKind> = (bits: number, node: NodeOfKind<K>) => NodeSize;

/** By the widest value on the node's ports, 0 where none is, and by the rows its settings give it */
const KIND_SIZES: { [K in Exclude<NodeKind, 'operation'>]: Sizer<K> } = {
  number: (bits, { converters = [] }) => ({
    width: bits < 32 ? 200 : 354,
    height: 149 + valueRows(bits) + formatRows(converters, bits),
  }),
  'mapper.bits': bits => bitsSize(bits),
  'mapper.color32': () => ({ width: 384, height: 375 }),
  'selector.integer-words': (bits, { selections = [] }) => {
    const { height } = wordsLayout(bits, selections);
    if (!bits) return { width: 280, height };
    const labels = selections.length ? (bits < 256 ? 18 : 32) : 0;
    return { width: (bits < 256 ? 322 : 422) + labels, height };
  },
  'selector.color-rgba': () => ({ width: 200, height: 249 }),
  'selector.bit-range': (bits, node) => ({
    width: 280,
    height: (bits ? 102 : 138) + bitRanges(node).length * RANGE_ROW,
  }),
  'composer.integer-words': (bits, node) => ({
    width: 300,
    height: Math.max(bits ? 107 : 141, 45 + composerWords(node).wordCount * 20),
  }),
  'composer.color-rgba': () => ({ width: 210, height: 283 }),
  'converter.endianness': bits => ({ width: 240, height: at(ENDIAN_HEIGHTS, bits) }),
  'monitor.number': (bits, { converters = NUMBER_MONITOR_DEFAULT_CONVERTERS }) =>
    bits
      ? {
          width: bits < 32 ? 202 : 346,
          height:
            112 +
            valueRows(bits) +
            formatRows(converters, bits) +
            (bits > 256 && converters.includes('FLOAT') ? MONITOR_NO_FLOAT : 0),
        }
      : { width: 202, height: 108 },
  'monitor.color': bits => (bits < 32 ? { width: 202, height: 108 } : { width: 376, height: 247 }),
  'monitor.bits': bits => (bits ? bitsSize(bits) : { width: 202, height: 108 }),
  'monitor.led': bits => ({ width: at(LED_WIDTHS, bits), height: 171 }),
  switch: () => ({ width: 200, height: 86 }),
  reroute: () => ({ width: 32, height: 32 }),
};

/** The width of the value that decides how large a node is drawn, and 0 without one */
function shownBits(node: CalculatorNode, ports: PortValues | undefined): number {
  if (node.type === 'operation') return getNodeValue(node, ports)?.bits ?? 0;
  return Math.max(0, ...[...(ports?.values() ?? [])].map(value => value?.bits ?? 0));
}

const sizeOf = (kind: Exclude<NodeKind, 'operation'>, bits: number, node: CalculatorNode) =>
  (KIND_SIZES[kind] as (bits: number, node: CalculatorNode) => NodeSize)(bits, node);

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
          {
            bits,
            ...(kind ? sizeOf(kind, bits, node) : { width: 360, height: PLAIN }),
          },
        ];
      const isFloat = !!getNodeValue(node, ports.get(node.id))?.float;
      return [node.id, { bits, ...operationSize(node as OperationNode, bits, isFloat) }];
    })
  );
}
