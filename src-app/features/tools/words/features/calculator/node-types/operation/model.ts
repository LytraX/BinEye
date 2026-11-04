import { nanoid } from 'nanoid';
import type { TranslationKey } from '@i18n';
import type { OperationFlag } from '@shared/format/document';
import { numberToAZBase } from '@utils/string';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import type { ComputedValue, PortValues } from '../../hooks/use-node-values';
import type { NodeInputs, NodeKindModel, NumberReferences } from '../types';
import { isNumberNodeSigned } from '../number/model';
import {
  flagPortValue,
  flagsFor,
  isShiftOperation,
  mod,
  OperationOperands,
  OperationOutcome,
  operationFunctions,
} from './operations';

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

/** Operations with one receiver: NOT and the two arithmetic operations that read only A */
function isUnaryOperation(operation: BitOperation): boolean {
  return (
    operation === BitOperations.BitwiseNot ||
    operation === BitOperations.Negate ||
    operation === BitOperations.Absolute
  );
}

/** Receivers of AND / OR / XOR, in order; the node uses the first `inputCount` */
const AND_OR_XOR_INPUTS = ['a', 'b', 'c', 'd', 'e', 'f'].map(label => `input-${label}`);

/** The operation's receiver port ids, in order (what `compute` reads) */
function receiverPorts(node: OperationNode): string[] {
  if (isUnaryOperation(node.operation)) return ['input-a'];
  if (hasDynamicInputs(node.operation)) {
    return AND_OR_XOR_INPUTS.slice(0, node.inputCount ?? 2);
  }
  return ['input-a', 'input-b'];
}

// ---------------------------------------------------------------------------
// Ports: labels are raw ASCII marks, tooltips are i18n keys (OPERATION.md,
// "Ports", "Tooltips, per operation", "Labels are not translated")
// ---------------------------------------------------------------------------

/** The tooltip keys of each arithmetic operation's A / B / output ports */
const ARITHMETIC_PORT_TOOLTIPS: Partial<
  Record<BitOperation, { a: TranslationKey; b: TranslationKey; output: TranslationKey }>
> = {
  [BitOperations.Add]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.sum',
  },
  [BitOperations.Sub]: {
    a: 'tools.words.nodes.operationPort.minuend',
    b: 'tools.words.nodes.operationPort.subtrahend',
    output: 'tools.words.nodes.operationPort.difference',
  },
  [BitOperations.Mul]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.lowHalf',
  },
  [BitOperations.Div]: {
    a: 'tools.words.nodes.operationPort.dividend',
    b: 'tools.words.nodes.operationPort.divisor',
    output: 'tools.words.nodes.operationPort.quotient',
  },
  [BitOperations.Mod]: {
    a: 'tools.words.nodes.operationPort.dividend',
    b: 'tools.words.nodes.operationPort.divisor',
    output: 'tools.words.nodes.operationPort.remainder',
  },
  [BitOperations.Min]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.theSmaller',
  },
  [BitOperations.Max]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.theLarger',
  },
};

/**
 * Port labels that are words, not letters (OPERATION.md, "Ports"): an amount operation names its
 * amount, and the three arithmetic operations whose order matters name their roles, so crossed
 * wires read wrong on the node, not only in a tooltip. The words stay English
 */
const WORD_LABELS: Partial<Record<BitOperation, { a: string; b: string }>> = {
  [BitOperations.ShiftLeft]: { a: 'VALUE', b: 'SHIFT' },
  [BitOperations.ShiftRight]: { a: 'VALUE', b: 'SHIFT' },
  [BitOperations.ShiftRightUnsigned]: { a: 'VALUE', b: 'SHIFT' },
  [BitOperations.Sub]: { a: 'VALUE', b: 'MINUS' },
  [BitOperations.Div]: { a: 'DIVIDEND', b: 'DIVISOR' },
  [BitOperations.Mod]: { a: 'DIVIDEND', b: 'DIVISOR' },
};

/** Each flag port's untranslated mark (inside the row text) and tooltip */
const FLAG_PORTS: Record<OperationFlag, { mark: string; tooltip: TranslationKey }> = {
  carry: { mark: 'CY', tooltip: 'tools.words.nodes.operationPort.carryOut' },
  borrow: { mark: 'BW', tooltip: 'tools.words.nodes.operationPort.borrowOut' },
  overflow: { mark: 'OV', tooltip: 'tools.words.nodes.operationPort.resultDoesNotFit' },
};

/** The flag's word in the body; the row reads e.g. `Carry (CY)` (OPERATION.md, "Flags") */
export function operationFlagLabelKey(flag: OperationFlag): TranslationKey {
  return `tools.words.nodes.operationFlag.${flag}`;
}

/** The flag's mark in the row text; marks stay English like every port label */
export function operationFlagMark(flag: OperationFlag): string {
  return FLAG_PORTS[flag].mark;
}

/** The id of the body row a flag's dot is anchored to (the anchorRefs key) */
export function flagAnchorId(flag: OperationFlag): string {
  return `flag-${flag}`;
}

/**
 * The flag ports the node exposes. Each rides its option row (F7): `positionMode: 'anchor'`
 * keeps the dot on the right edge at the row's height, and the row's right-aligned text is the
 * port's label, like the Number node's `Mapper`. The dot has no label of its own.
 */
function flagPortDefinitions(node: OperationNode): ConnectionPointDefinition[] {
  return flagsFor(node).map(flag => ({
    id: flag,
    type: 'transmitter' as const,
    x: 1,
    y: 0.5, // until the row is measured, and in the export: beside the result dot
    positionMode: 'anchor',
    anchorId: flagAnchorId(flag),
    anchorAlign: null,
    anchorVerticalAlign: 'center',
    dataType: 'number',
    description: { key: FLAG_PORTS[flag].tooltip },
  }));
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
    const operation = node.operation;
    const arithmetic = ARITHMETIC_PORT_TOOLTIPS[operation];
    // arithmetic names its output (Sum, Quotient, The smaller, ...); everything else says Result
    const result: ConnectionPointDefinition['description'] = {
      key: arithmetic?.output ?? 'tools.words.nodes.operationPort.result',
    };

    definitions.push({
      id: 'output',
      type: 'transmitter',
      x: 1,
      y: 0.5,
      dataType: 'number',
      description: result,
    });
    definitions.push(...flagPortDefinitions(node));

    // Unary operations (NOT, negate, absolute) have one input
    if (isUnaryOperation(operation)) {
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
      const words = WORD_LABELS[operation];
      // `div` and `mod` turn B red with their own tooltip when it holds zero ("Invalid and empty")
      const divideByZero = operation === BitOperations.Div || operation === BitOperations.Mod;

      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.35,
        dataType: 'number',
        label: words?.a ?? 'A',
        description: {
          key: isShift
            ? 'tools.words.nodes.operationPort.valueToShift'
            : (arithmetic?.a ?? 'tools.words.nodes.operationPort.value'),
        },
      });
      definitions.push({
        id: 'input-b',
        type: 'receiver',
        x: 0,
        y: 0.65,
        dataType: 'number',
        label: words?.b ?? 'B',
        description: {
          key: isShift
            ? 'tools.words.nodes.operationPort.shiftBy'
            : (arithmetic?.b ?? 'tools.words.nodes.operationPort.value'),
        },
        invalidDescription: divideByZero
          ? { key: 'tools.words.nodes.operationInvalid.divideByZero' }
          : undefined,
      });
    }

    return definitions;
  },

  compute(node, inputs, { references }) {
    const { value, flags } = computeOperation(node, inputs, references);
    const entries: [string, ComputedValue][] = [['output', value]];
    for (const flag of flagsFor(node)) {
      // A flag is a 1-bit unsigned value; with no result the flag ports carry nothing
      entries.push([flag, value === null ? null : flagPortValue(flags?.[flag])]);
    }
    return entries;
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },

  detail(node, ports) {
    // DIV shows its remainder under the quotient: integer division drops the fraction, and the
    // body says what was dropped (`2 / 84` reads `0`, remainder `2`)
    if (node.operation !== BitOperations.Div) return null;
    if (!ports?.get('output')) return null;
    return mod(ports.get('input-a') ?? null, ports.get('input-b') ?? null).value;
  },

  invalidPorts(node, { portValues }) {
    // `div` or `mod` with zero at B: invalid, B's dot red, no result (OPERATION.md)
    if (node.operation !== BitOperations.Div && node.operation !== BitOperations.Mod) {
      return [];
    }
    const b = portValues.get(node.id)?.get('input-b');
    return b !== null && b !== undefined && (b.value & ((1n << BigInt(b.bits)) - 1n)) === 0n
      ? ['input-b']
      : [];
  },
};

/** Hand the node's ports to its operation's pure function (the math is in `operations.ts`) */
function computeOperation(
  node: OperationNode,
  inputs: NodeInputs,
  sheets: NumberReferences
): OperationOutcome {
  // A node of an unknown operation (which the schema refuses) computes nothing, as in 2.0
  const compute = operationFunctions[node.operation];
  if (!compute) return { value: null };
  const operands: OperationOperands = {
    a: inputs.value('input-a'),
    b: inputs.value('input-b'),
    inputs: receiverPorts(node)
      .map(port => inputs.value(port))
      .filter((value): value is NonNullable<ComputedValue> => value !== null),
    aSigned: isNumberNodeSigned(inputs.source('input-a'), sheets),
    wrap: node.wrap === true,
  };
  return compute(operands);
}

/** The flag's plain-English word in the copy text (models do not translate) */
const FLAG_COPY_WORDS: Record<OperationFlag, string> = {
  carry: 'Carry',
  borrow: 'Borrow',
  overflow: 'Overflow',
};

/**
 * "Copy all values" of an operation: `Value: <v>` the body shows, plus one line per flag that is
 * switched on, with the 1 or 0 on its dot; `null` without a result (OPERATION.md, "More menu,
 * copy text, export").
 */
export function operationCopyText(
  node: OperationNode,
  value: ComputedValue,
  ports?: PortValues
): string | null {
  if (value === null) return null;
  const mask = (1n << BigInt(value.bits)) - 1n;
  const pattern = value.value & mask;
  const top = 1n << BigInt(value.bits - 1);
  const shown = value.signed && (pattern & top) !== 0n ? pattern - (mask + 1n) : pattern;
  const lines = [`Value: ${shown}`];
  for (const flag of flagsFor(node)) {
    lines.push(`${FLAG_COPY_WORDS[flag]}: ${ports?.get(flag)?.value === 1n ? 1 : 0}`);
  }
  return lines.join('\n');
}
