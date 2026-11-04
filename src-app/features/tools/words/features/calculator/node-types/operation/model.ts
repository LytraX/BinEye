import { nanoid } from 'nanoid';
import type { TranslationKey } from '@i18n';
import type { OperationFlag, Resolution } from '@shared/format/document';
import { numberToAZBase } from '@utils/string';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '../../helpers/connection-helpers';
import type { ComputedValue, PortValues } from '../../hooks/use-node-values';
import type { NodeInputs, NodeKindModel, NumberReferences } from '../types';
import { isNumberNodeSigned } from '../number/model';
import {
  amountControlState,
  AmountControlState,
  amountFamilyOf,
  createAmount,
  createTargetBits,
  flagPortValue,
  flagsFor,
  isTargetWidthOperation,
  mod,
  OperationOperands,
  OperationOutcome,
  operationFunctions,
  targetWidthOf,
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

/** Operations with one receiver: NOT, the two arithmetic operations that read only A, the
 * five counting operations (OPERATION.md, "Bits") and the six width and sign operations */
const UNARY_OPERATIONS: readonly BitOperation[] = [
  BitOperations.BitwiseNot,
  BitOperations.Negate,
  BitOperations.Absolute,
  BitOperations.Popcount,
  BitOperations.LeadingZeros,
  BitOperations.TrailingZeros,
  BitOperations.HighestBit,
  BitOperations.Parity,
  BitOperations.SignExtend,
  BitOperations.ZeroExtend,
  BitOperations.Truncate,
  BitOperations.Resize,
  BitOperations.AsSigned,
  BitOperations.AsUnsigned,
];

function isUnaryOperation(operation: BitOperation): boolean {
  return UNARY_OPERATIONS.includes(operation);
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

/** The bits operations' A / B / output tooltips (OPERATION.md, "Tooltips, per operation") */
const BITS_PORT_TOOLTIPS: Partial<
  Record<BitOperation, { a: TranslationKey; b?: TranslationKey; output: TranslationKey }>
> = {
  [BitOperations.ShiftLeft]: {
    a: 'tools.words.nodes.operationPort.valueToShift',
    b: 'tools.words.nodes.operationPort.shiftBy',
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.ShiftRight]: {
    a: 'tools.words.nodes.operationPort.valueToShift',
    b: 'tools.words.nodes.operationPort.shiftBy',
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.ShiftRightUnsigned]: {
    a: 'tools.words.nodes.operationPort.valueToShift',
    b: 'tools.words.nodes.operationPort.shiftBy',
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.RotateLeft]: {
    a: 'tools.words.nodes.operationPort.valueToRotate',
    b: 'tools.words.nodes.operationPort.rotateBy',
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.RotateRight]: {
    a: 'tools.words.nodes.operationPort.valueToRotate',
    b: 'tools.words.nodes.operationPort.rotateBy',
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.Popcount]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.count',
  },
  [BitOperations.LeadingZeros]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.count',
  },
  [BitOperations.TrailingZeros]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.count',
  },
  [BitOperations.HighestBit]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.count',
  },
  [BitOperations.Parity]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.count',
  },
  [BitOperations.BitTest]: {
    a: 'tools.words.nodes.operationPort.value',
    b: 'tools.words.nodes.operationPort.bitToRead',
    output: 'tools.words.nodes.operationPort.bit01',
  },
};

/** The compare tooltips: the ports read as `A < B` (OPERATION.md, "Tooltips, per operation") */
const COMPARE_PORT_TOOLTIPS = {
  a: 'tools.words.nodes.operationPort.leftValue',
  b: 'tools.words.nodes.operationPort.rightValue',
  output: 'tools.words.nodes.operationPort.oneOrZero',
} as const satisfies { a: TranslationKey; b: TranslationKey; output: TranslationKey };

/** The four width operations share theirs, and so do the two sign readings */
const WIDTH_PORT_TOOLTIPS = {
  a: 'tools.words.nodes.operationPort.valueToResize',
  output: 'tools.words.nodes.operationPort.atTargetWidth',
} as const satisfies { a: TranslationKey; output: TranslationKey };

const SIGN_PORT_TOOLTIPS = {
  a: 'tools.words.nodes.operationPort.value',
  output: 'tools.words.nodes.operationPort.otherReading',
} as const satisfies { a: TranslationKey; output: TranslationKey };

/** The compare, width and sign tooltips (task T4) */
const COMPARE_WIDTH_PORT_TOOLTIPS: Partial<
  Record<BitOperation, { a: TranslationKey; b?: TranslationKey; output: TranslationKey }>
> = {
  [BitOperations.Equals]: COMPARE_PORT_TOOLTIPS,
  [BitOperations.NotEquals]: COMPARE_PORT_TOOLTIPS,
  [BitOperations.LessThan]: COMPARE_PORT_TOOLTIPS,
  [BitOperations.LessOrEqual]: COMPARE_PORT_TOOLTIPS,
  [BitOperations.SignExtend]: WIDTH_PORT_TOOLTIPS,
  [BitOperations.ZeroExtend]: WIDTH_PORT_TOOLTIPS,
  [BitOperations.Truncate]: WIDTH_PORT_TOOLTIPS,
  [BitOperations.Resize]: WIDTH_PORT_TOOLTIPS,
  [BitOperations.AsSigned]: SIGN_PORT_TOOLTIPS,
  [BitOperations.AsUnsigned]: SIGN_PORT_TOOLTIPS,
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
  [BitOperations.RotateLeft]: { a: 'VALUE', b: 'ROTATE' },
  [BitOperations.RotateRight]: { a: 'VALUE', b: 'ROTATE' },
  [BitOperations.BitTest]: { a: 'VALUE', b: 'BIT' },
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

/** The shift and rotate `carry` says what bit it is, not just "Carry out" (spec tooltip table) */
const FLAG_TOOLTIP_OVERRIDES: Partial<
  Record<BitOperation, Partial<Record<OperationFlag, TranslationKey>>>
> = {
  [BitOperations.ShiftLeft]: { carry: 'tools.words.nodes.operationPort.lastBitShiftedOut' },
  [BitOperations.ShiftRight]: { carry: 'tools.words.nodes.operationPort.lastBitShiftedOut' },
  [BitOperations.ShiftRightUnsigned]: {
    carry: 'tools.words.nodes.operationPort.lastBitShiftedOut',
  },
  [BitOperations.RotateLeft]: { carry: 'tools.words.nodes.operationPort.wrappedBit' },
  [BitOperations.RotateRight]: { carry: 'tools.words.nodes.operationPort.wrappedBit' },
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
    description: {
      key: FLAG_TOOLTIP_OVERRIDES[node.operation]?.[flag] ?? FLAG_PORTS[flag].tooltip,
    },
  }));
}

export const operationModel: NodeKindModel<'operation', OperationNode, OperationCreateOptions> = {
  kind: 'operation',

  create({ x, y }, { operation }) {
    // A new shift or rotate starts at amount 1 and a new bit-test at 0, so a new shift is a
    // shift and not a no-op; a 2.0 node has no `amount` and the reader never adds one. A new
    // width operation starts at a target width (16, or 8 for truncate) for the same reason
    const amount = createAmount(operation);
    const targetBits = createTargetBits(operation);
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Operation,
      x,
      y,
      operation,
      ...(hasDynamicInputs(operation) && { inputCount: 2 }),
      ...(amount !== null && { amount }),
      ...(targetBits !== null && { targetBits }),
    };
  },

  ports(node) {
    const definitions: ConnectionPointDefinition[] = [];
    const operation = node.operation;
    // The per-operation tooltips (spec "Tooltips, per operation"); everything unlisted says Result
    const tooltips =
      ARITHMETIC_PORT_TOOLTIPS[operation] ??
      BITS_PORT_TOOLTIPS[operation] ??
      COMPARE_WIDTH_PORT_TOOLTIPS[operation];
    const result: ConnectionPointDefinition['description'] = {
      key: tooltips?.output ?? 'tools.words.nodes.operationPort.result',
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

    // Unary operations (NOT, negate, absolute, counting, width and sign) have one input
    if (isUnaryOperation(operation)) {
      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.5,
        dataType: 'number',
        label: 'A',
        description: { key: tooltips?.a ?? 'tools.words.nodes.operationPort.value' },
        // `highest-bit` of zero turns A's dot red with its own tooltip ("Invalid and empty")
        invalidDescription:
          operation === BitOperations.HighestBit
            ? { key: 'tools.words.nodes.operationInvalid.noSetBit' }
            : undefined,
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
      // The amount and order-sensitive operations name their ports by what they are; the words
      // stay English (OPERATION.md, "Labels are not translated"), the tooltip is the translatable half
      const words = WORD_LABELS[operation];
      // `div` and `mod` turn B red with their own tooltip when it holds zero; `bit-test` turns it
      // red when the port decides an amount at or above the width ("Invalid and empty")
      const invalidDescription =
        operation === BitOperations.Div || operation === BitOperations.Mod
          ? { key: 'tools.words.nodes.operationInvalid.divideByZero' as TranslationKey }
          : operation === BitOperations.BitTest
            ? { key: 'tools.words.nodes.operationInvalid.bitOutOfRange' as TranslationKey }
            : undefined;

      definitions.push({
        id: 'input-a',
        type: 'receiver',
        x: 0,
        y: 0.35,
        dataType: 'number',
        label: words?.a ?? 'A',
        description: { key: tooltips?.a ?? 'tools.words.nodes.operationPort.value' },
      });
      definitions.push({
        id: 'input-b',
        type: 'receiver',
        x: 0,
        y: 0.65,
        dataType: 'number',
        label: words?.b ?? 'B',
        description: { key: tooltips?.b ?? 'tools.words.nodes.operationPort.value' },
        invalidDescription,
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
    const ports = portValues.get(node.id);
    const at = (port: string): ComputedValue => {
      const value = ports?.get(port);
      return value === undefined ? null : value;
    };
    switch (node.operation) {
      // `div` or `mod` with zero at B: invalid, B's dot red, no result (OPERATION.md)
      case BitOperations.Div:
      case BitOperations.Mod: {
        const b = at('input-b');
        return b !== null && (b.value & ((1n << BigInt(b.bits)) - 1n)) === 0n ? ['input-b'] : [];
      }
      // `highest-bit` of zero: A's dot red, tooltip "No bit is set", no result
      case BitOperations.HighestBit: {
        const a = at('input-a');
        return a !== null && (a.value & ((1n << BigInt(a.bits)) - 1n)) === 0n ? ['input-a'] : [];
      }
      // `bit-test` with an amount at or above the width: invalid; the BIT dot is red only when
      // the port decides the amount ("Invalid and empty") — from the control the dot stays calm
      case BitOperations.BitTest: {
        const b = ports?.get('input-b');
        const a = ports?.get('input-a');
        if (ports?.has('input-b') !== true || b === null || b === undefined) return [];
        if (a === null || a === undefined) return [];
        const raw = b.value & ((1n << BigInt(b.bits)) - 1n);
        return raw >= BigInt(a.bits) ? ['input-b'] : [];
      }
      default:
        return [];
    }
  },
};

/**
 * The body's amount control state for an amount node, read from its port values: an
 * unconnected receiver is absent from the map, a connected one carries its value or `null`
 * (`use-node-values.ts`). `null` for an operation without an amount.
 */
export function amountControlFor(
  node: OperationNode,
  ports: PortValues | undefined
): AmountControlState | null {
  const family = amountFamilyOf(node.operation);
  if (family === null) return null;
  const a = ports?.get('input-a') ?? null;
  const b = ports?.get('input-b') ?? null;
  return amountControlState(
    family,
    a?.bits ?? null,
    b,
    ports?.has('input-b') ?? false,
    node.amount
  );
}

/** What the body's target-width control shows (OPERATION.md, "The node body") */
export interface TargetWidthControlState {
  /** The stored target; `null` is the unset state (missing, or not a stored width) */
  target: Resolution | null;
  /** A's own width, marked in the list; `null` with no value on A */
  aBits: BitIntResolution | null;
}

/** The target-width control's state for a width operation; `null` for every other operation */
export function targetWidthControlFor(
  node: OperationNode,
  ports: PortValues | undefined
): TargetWidthControlState | null {
  if (!isTargetWidthOperation(node.operation)) return null;
  return {
    target: targetWidthOf(node.targetBits),
    aBits: ports?.get('input-a')?.bits ?? null,
  };
}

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
    amount: node.amount,
    targetBits: node.targetBits,
    // A value can only arrive over a wire, so either mark means `input-b` is connected
    bConnected: inputs.source('input-b') !== undefined || inputs.value('input-b') !== null,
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
