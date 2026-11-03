import { nanoid } from 'nanoid';
import type { TranslationKey } from '@i18n';
import { numberToAZBase } from '@utils/string';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeInputs, NodeKindModel, NumberReferences } from '../types';
import { isNumberNodeSigned } from '../number/model';
import { isShiftOperation, OperationOperands, operationFunctions } from './operations';

/** One kind for every operation; `operation` is the node's data */
export type OperationNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Operation }>;

export interface OperationCreateOptions {
  operation: BitOperation;
}

/** The operation's label (AND, <<, ...): toolbar, node header and export */
export function operationLabelKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operations.${operation}`;
}

/** The operation's name (And, Shift left, ...): the palette entry only, beside the symbol */
export function operationNameKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operationNames.${operation}`;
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

/** Receivers of AND / OR / XOR, in order; the node uses the first `inputCount` */
const AND_OR_XOR_INPUTS = ['a', 'b', 'c', 'd', 'e', 'f'].map(label => `input-${label}`);

/** The operation's receiver port ids, in order (what `compute` reads) */
function receiverPorts(node: OperationNode): string[] {
  if (node.operation === BitOperations.BitwiseNot) return ['input-a'];
  if (hasDynamicInputs(node.operation)) {
    return AND_OR_XOR_INPUTS.slice(0, node.inputCount ?? 2);
  }
  return ['input-a', 'input-b'];
}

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
    const result: ConnectionPointDefinition['description'] = {
      key: 'tools.words.nodes.operationPort.result',
    };

    definitions.push({
      id: 'output',
      type: 'transmitter',
      x: 1,
      y: 0.5,
      dataType: 'number',
      description: result,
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
        description: { key: 'tools.words.nodes.operationPort.value' },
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
          description: { key: 'tools.words.nodes.operationPort.value' },
        });
      }
    }
    // Binary operations have two inputs
    else {
      // A shift names its ports by what they are: the words stay English (OPERATION.md,
      // "Labels are not translated"); the tooltip is the translatable half
      const isShift = isShiftOperation(operation);

      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.35,
        dataType: 'number',
        label: isShift ? 'VALUE' : 'A',
        description: {
          key: isShift
            ? 'tools.words.nodes.operationPort.valueToShift'
            : 'tools.words.nodes.operationPort.value',
        },
      });
      definitions.push({
        id: 'input-b',
        type: 'receiver',
        x: 0,
        y: 0.65,
        dataType: 'number',
        label: isShift ? 'SHIFT' : 'B',
        description: {
          key: isShift
            ? 'tools.words.nodes.operationPort.shiftBy'
            : 'tools.words.nodes.operationPort.value',
        },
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

/** Hand the node's ports to its operation's pure function (the math is in `operations.ts`) */
function computeOperation(
  node: OperationNode,
  inputs: NodeInputs,
  sheets: NumberReferences
): ComputedValue {
  // A node of an unknown operation (which the schema refuses) computes nothing, as in 2.0
  const compute = operationFunctions[node.operation];
  if (!compute) return null;
  const operands: OperationOperands = {
    a: inputs.value('input-a'),
    b: inputs.value('input-b'),
    inputs: receiverPorts(node)
      .map(port => inputs.value(port))
      .filter((value): value is NonNullable<ComputedValue> => value !== null),
    aSigned: isNumberNodeSigned(inputs.source('input-a'), sheets),
  };
  return compute(operands);
}
