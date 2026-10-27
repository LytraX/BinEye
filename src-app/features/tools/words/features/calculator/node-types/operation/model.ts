import { nanoid } from 'nanoid';
import type { TranslationKey } from '@i18n';
import { numberToAZBase } from '@utils/string';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { BitsSheetReference } from '@/words/stores/calculator-store';
import type { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeInputs, NodeKindModel } from '../types';
import { isNumberNodeSigned } from '../number/model';

/** One kind for every operation; `operation` is the node's data */
export type OperationNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Operation }>;

export interface OperationCreateOptions {
  operation: BitOperation;
}

/** The operation's label (AND, <<, ...): toolbar, node header and export */
export function operationLabelKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operations.${operation}`;
}

export interface DynamicInputCountDefinition {
  supportsDynamicInputs: boolean;
  minInputs: number;
  maxInputs: number;
}

/** Whether the operation takes a variable number of inputs (AND, OR, XOR: 2 to 6) */
function hasDynamicInputs(operation: BitOperation): boolean {
  return (
    operation === BitOperations.BitwiseAnd ||
    operation === BitOperations.BitwiseOr ||
    operation === BitOperations.BitwiseXor
  );
}

export function getNodeDynamicInputCountDefinitions(
  node: OperationNode
): DynamicInputCountDefinition {
  if (hasDynamicInputs(node.operation)) {
    return {
      supportsDynamicInputs: true,
      minInputs: 2,
      maxInputs: 6,
    };
  }

  return {
    supportsDynamicInputs: false,
    minInputs: 2,
    maxInputs: 2,
  };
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

export const operationModel: NodeKindModel<'operation', OperationNode, OperationCreateOptions> = {
  kind: 'operation',

  create({ x, y }, { operation }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Operation,
      x,
      y,
      operation,
      ...(hasDynamicInputs(operation) && { inputCount: 2 }),
    };
  },

  ports(node) {
    const definitions: ConnectionPointDefinition[] = [];

    definitions.push({
      id: 'output',
      type: 'transmitter',
      x: 1,
      y: 0.5,
      dataType: 'number',
    });

    const operation = node.operation;

    // Unary operations (NOT) have one input
    if (operation === BitOperations.BitwiseNot) {
      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.5,
        dataType: 'number',
        label: 'A',
      });
    }
    // Operations that support dynamic input count (AND, OR, XOR)
    else if (hasDynamicInputs(operation)) {
      const inputCount = node.inputCount ?? 2; // Default to 2 inputs

      for (let i = 0; i < inputCount; i++) {
        const yPosition = inputCount === 1 ? 0.5 : 0.25 + (i / (inputCount - 1)) * 0.6; // Distribute evenly from 0.2 to 0.8
        const letterId = numberToAZBase(i + 1, { letterCase: 'lower' });

        definitions.push({
          id: `input-${letterId}`,
          type: 'receiver',
          x: 0,
          y: yPosition,
          dataType: 'number',
          label: letterId.toUpperCase(),
        });
      }
    }
    // Binary operations have two inputs
    else {
      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.35,
        dataType: 'number',
        label: 'A',
      });
      definitions.push({
        id: 'input-b',
        type: 'receiver',
        x: 0,
        y: 0.65,
        dataType: 'number',
        label: 'B',
      });
    }

    return definitions;
  },

  compute(node, inputs, { references }) {
    return [['output', computeOperation(node, inputs, references)]];
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },
};

function computeOperation(
  node: OperationNode,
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
