import { useMemo } from 'react';
import { BitOperations, BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNodeMapperTypes,
  CalculatorNodeSelectorTypes,
} from '@shared/tools/words/domain/nodes';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import { Edge, getNodeLoops, nodeEdges, topologicalOrder } from '../graph/edges';
import { isColorRGBAInputWidthValid } from '../helpers/connection-helpers';
import { computeColor32MapperValue } from '../helpers/color32-mapper-value';
import { integerWordsPortId } from '../nodes/selector/integer-words-ports';
import type { BitsSheetReference } from '@/words/stores';

export type ComputedValue = { value: bigint; bits: BitIntResolution } | null;

/**
 * Values of one node's ports, by port id. A connected receiver holds the value that arrives
 * (`null` when none does); a transmitter holds the value it sends. Unconnected receivers are
 * absent.
 */
export type PortValues = ReadonlyMap<string, ComputedValue>;

export interface ComputedNodeValues {
  /** Port values of every node, by node id */
  ports: Map<string, PortValues>;
  /** Bit resolution per Number node that has a value */
  bitResolutionMap: Map<string, BitIntResolution>;
}

/** Value of a Number node (atomic, or linked through its sheet reference); `null` for a dead link */
export function getNumberNodeValue(
  node: CalculatorNode,
  sheets: Map<string, BitsSheetReference>
): ComputedValue {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet
      ? { value: referencedSheet.int.getValue(), bits: referencedSheet.int.getResolution() }
      : null;
  }
  if (isBitIntNumberNode(node)) {
    return { value: node.data.int.getValue(), bits: node.data.int.getResolution() };
  }
  return null;
}

/**
 * Whether a Number node's value is signed: its sign map (atomic: the node's, linked: the
 * reference's) marks its top resolution as signed. Values of other node types are unsigned.
 */
export function isNumberNodeSigned(
  node: CalculatorNode | undefined,
  sheets: Map<string, BitsSheetReference>
): boolean {
  if (isReferencedNumberNode(node)) {
    const referencedSheet = sheets.get(node.refId);
    return referencedSheet?.signMap.getTop(referencedSheet.int.getResolution()) ?? false;
  }
  if (isBitIntNumberNode(node)) {
    return node.data.signMap?.getTop(node.data.int.getResolution()) ?? false;
  }
  return false;
}

type ShiftOperation =
  | typeof BitOperations.ShiftLeft
  | typeof BitOperations.ShiftRight
  | typeof BitOperations.ShiftRightUnsigned;

/**
 * Shift `value` (A, `bits` wide) by `amount` (B's value). The result has A's width.
 *
 * - `<<` and `>>>` are logical shifts within A's width.
 * - `>>` is arithmetic: it fills with A's top bit when A is signed, otherwise it is `>>>`.
 *
 * Amounts >= the width shift everything out (0, or all ones for a negative A with `>>`), so no
 * BigInt wider than A is ever built.
 */
export function shiftValue(
  operation: ShiftOperation,
  value: bigint,
  bits: BitIntResolution,
  amount: bigint,
  signed: boolean
): bigint {
  const width = BigInt(bits);
  const mask = (1n << width) - 1n;
  const a = value & mask;
  const negative =
    operation === BitOperations.ShiftRight && signed && ((a >> (width - 1n)) & 1n) === 1n;

  if (amount >= width) {
    return negative ? mask : 0n;
  }

  switch (operation) {
    case BitOperations.ShiftLeft:
      return (a << amount) & mask;
    case BitOperations.ShiftRightUnsigned:
      return a >> amount;
    case BitOperations.ShiftRight:
      // A negative A fills the vacated top `amount` bits with ones
      return negative ? (a >> amount) | (mask ^ (mask >> amount)) : a >> amount;
  }
}

/** Receivers of AND / OR / XOR, in order; the node uses the first `inputCount` */
const AND_OR_XOR_INPUTS = ['a', 'b', 'c', 'd', 'e', 'f'].map(label => `input-${label}`);

/** Color RGBA selector outputs and the first bit of their byte in the 32-bit color */
const RGBA_OUTPUTS: [string, number][] = [
  ['output-r', 0],
  ['output-g', 8],
  ['output-b', 16],
  ['output-a', 24],
];

/** Word `index` (from the least significant end) of `input`, `bits` wide; `null` past its width */
function extractWord(
  input: NonNullable<ComputedValue>,
  bits: number,
  index: number
): ComputedValue {
  const startBit = index * bits;
  if (startBit + bits > input.bits) {
    return null;
  }
  const wordMask = (1n << BigInt(bits)) - 1n;
  return {
    value: (input.value >> BigInt(startBit)) & wordMask,
    // Selector word sizes are valid resolutions, except 4-bit words (of an 8-bit input): 8
    bits: bits >= 8 ? (bits as BitIntResolution) : 8,
  };
}

interface NodeInputs {
  /** Value at a receiver port; `null` when unconnected or nothing arrives */
  value(port: string): ComputedValue;
  /** The node feeding a receiver port */
  source(port: string): CalculatorNode | undefined;
}

function computeOperation(
  node: Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Operation }>,
  inputs: NodeInputs,
  sheets: Map<string, BitsSheetReference>
): ComputedValue {
  switch (node.operation) {
    case BitOperations.BitwiseNot: {
      const inputA = inputs.value('input-a');
      if (inputA === null) return null;
      // Mask to the input's width to keep its resolution
      const mask = (1n << BigInt(inputA.bits)) - 1n;
      return { value: ~inputA.value & mask, bits: inputA.bits };
    }

    case BitOperations.BitwiseAnd:
    case BitOperations.BitwiseOr:
    case BitOperations.BitwiseXor: {
      // The connected inputs that have a value; fewer than two give no value
      const values = AND_OR_XOR_INPUTS.slice(0, node.inputCount ?? 2)
        .map(port => inputs.value(port))
        .filter(value => value !== null);
      if (values.length < 2) return null;

      // The result takes the widest input's width
      const maxBits = Math.max(...values.map(value => value.bits)) as BitIntResolution;
      let result = values[0].value;
      for (let i = 1; i < values.length; i++) {
        switch (node.operation) {
          case BitOperations.BitwiseAnd:
            result = result & values[i].value;
            break;
          case BitOperations.BitwiseOr:
            result = result | values[i].value;
            break;
          case BitOperations.BitwiseXor:
            result = result ^ values[i].value;
            break;
        }
      }
      return { value: result & ((1n << BigInt(maxBits)) - 1n), bits: maxBits };
    }

    case BitOperations.ShiftLeft:
    case BitOperations.ShiftRight:
    case BitOperations.ShiftRightUnsigned: {
      const inputA = inputs.value('input-a');
      const inputB = inputs.value('input-b');
      if (inputA === null || inputB === null) return null;
      // The result has the width of the value being shifted (A); B is the shift amount
      return {
        value: shiftValue(
          node.operation,
          inputA.value,
          inputA.bits,
          inputB.value,
          isNumberNodeSigned(inputs.source('input-a'), sheets)
        ),
        bits: inputA.bits,
      };
    }

    default:
      return null;
  }
}

/** The values a node sends from its transmitter ports */
function computeOutputs(
  node: CalculatorNode,
  inputs: NodeInputs,
  sheets: Map<string, BitsSheetReference>
): [string, ComputedValue][] {
  switch (node.type) {
    case CalculatorNodeTypes.Number: {
      const value = getNumberNodeValue(node, sheets);
      return [
        ['output', value],
        ['mapper-a', value],
      ];
    }

    case CalculatorNodeTypes.Operation:
      return [['output', computeOperation(node, inputs, sheets)]];

    case CalculatorNodeTypes.Selector: {
      const input = inputs.value('input');
      if (node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA) {
        const valid = input !== null && isColorRGBAInputWidthValid(input.bits);
        return RGBA_OUTPUTS.map(([port, startBit]) => [
          port,
          valid ? { value: (input.value >> BigInt(startBit)) & 0xffn, bits: 8 } : null,
        ]);
      }
      if (node.selectorType === CalculatorNodeSelectorTypes.IntegerWords) {
        return (node.selections ?? []).map(selection => [
          integerWordsPortId(selection),
          input && extractWord(input, selection.bits, selection.index),
        ]);
      }
      return [];
    }

    default:
      // Mappers and monitors only receive; unknown nodes have no ports
      return [];
  }
}

/**
 * Port values of every node, in one pass over the graph in topological order. Pure (no React):
 * used by the sheet, export and validity.
 *
 * Nodes in a loop (only possible in documents made before loops were refused) carry no value on
 * any port.
 */
export function computeNodeValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  sheets: Map<string, BitsSheetReference>
): ComputedNodeValues {
  const nodeMap = new Map(nodes.map(node => [node.id, node]));
  const ports = new Map<string, PortValues>();
  const bitResolutionMap = new Map<string, BitIntResolution>();
  const loops = getNodeLoops(edges);

  for (const nodeId of topologicalOrder([...nodeMap.keys()], edges, loops)) {
    const node = nodeMap.get(nodeId) as CalculatorNode;
    const inLoop = loops.has(nodeId);
    const own = new Map<string, ComputedValue>();
    const sources = new Map<string, string>();

    for (const { from, to } of nodeEdges(edges, nodeId)) {
      if (to.node !== nodeId) continue;
      sources.set(to.port, from.node);
      own.set(to.port, inLoop ? null : (ports.get(from.node)?.get(from.port) ?? null));
    }

    const inputs: NodeInputs = {
      value: port => own.get(port) ?? null,
      source: port => nodeMap.get(sources.get(port) ?? ''),
    };
    for (const [port, value] of computeOutputs(node, inputs, sheets)) {
      own.set(port, inLoop ? null : value);
    }
    ports.set(nodeId, own);

    const output = own.get('output');
    if (node.type === CalculatorNodeTypes.Number && output) {
      bitResolutionMap.set(nodeId, output.bits);
    }
  }

  return { ports, bitResolutionMap };
}

/**
 * The value a node shows: what it sends (Number, Operation), what it receives (Bits mapper,
 * selectors, monitors), or the color a Color32 mapper composes from its inputs.
 */
export function getNodeValue(node: CalculatorNode, ports: PortValues | undefined): ComputedValue {
  const port = (id: string) => ports?.get(id) ?? null;
  switch (node.type) {
    case CalculatorNodeTypes.Number:
    case CalculatorNodeTypes.Operation:
      return port('output');
    case CalculatorNodeTypes.Mapper:
      return node.mapType === CalculatorNodeMapperTypes.Color32
        ? computeColor32MapperValue(ports ?? new Map())
        : port('input-mapper');
    case CalculatorNodeTypes.Selector:
    case CalculatorNodeTypes.Monitor:
      return port('input');
    default:
      return null;
  }
}

export function useNodeValues(
  nodes: CalculatorNode[],
  edges: readonly Edge[],
  sheets: Map<string, BitsSheetReference>
) {
  return useMemo(() => computeNodeValues(nodes, edges, sheets), [nodes, edges, sheets]);
}
