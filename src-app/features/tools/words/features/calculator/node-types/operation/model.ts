import { nanoid } from 'nanoid';
import type { TranslationKey } from '@i18n';
import type { OperationFlag, Resolution } from '@shared/format/words';
import { numberToAZBase } from '@shared/utils/letter-numbers';
import { BitIntResolution, BitOperation, BitOperations } from '@shared/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { FLOAT_FORMATS, type FloatFormatName } from '@shared/utils/float/formats';
import { floatText } from '@shared/utils/float/text';
import type {
  ConnectionPointDefinition,
  PortDescription,
} from '@features/node-canvas/geometry/ports';
import type { ComputedValue, PortValues } from '../../hooks/use-node-values';
import type { NodeInputs, NodeKindModel } from '../model-types';
import {
  amountControlState,
  AmountControlState,
  amountFamilyOf,
  CARRY_OUT_PORT,
  createAmount,
  createTargetBits,
  flagPortValue,
  flagsFor,
  hasTargetWidthPicker,
  mod,
  OperationOperands,
  OperationOutcome,
  operationFunctions,
  targetWidthOf,
} from './operations';
import { FloatOperation, floatOperandPorts, isFloatOperation } from './float-operations';
import {
  autoFloatFormatForBits,
  floatIssueDescription,
  FloatResolution,
  floatSettingOf,
  resolveFloatFormat,
} from './float-format';

/** One kind for every operation; `operation` is the node's data */
export type OperationNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Operation }>;

export interface OperationCreateOptions {
  operation: BitOperation;
}

/** The operation's label (AND, <<, ...): node header, sidebar and export */
export function operationLabelKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operations.${operation}`;
}

/** The operation's name (And, Shift left, ...): the sidebar only, beside the symbol */
export function operationNameKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operationNames.${operation}`;
}

/** What the operation does: the sidebar's hover and the documentation's page */
export function operationDescriptionKey(operation: BitOperation): TranslationKey {
  return `tools.words.nodes.operationDescriptions.${operation}`;
}

export interface DynamicInputCountDefinition {
  supportsDynamicInputs: boolean;
  minInputs: number;
  maxInputs: number;
}

/**
 * Whether the operation takes a variable number of inputs: AND, OR, XOR, NAND, NOR, XNOR (2 to 6)
 * and the `mux`, whose count covers its data inputs only — `select` is always there
 */
function hasDynamicInputs(operation: BitOperation): boolean {
  return (
    operation === BitOperations.BitwiseAnd ||
    operation === BitOperations.BitwiseOr ||
    operation === BitOperations.BitwiseXor ||
    operation === BitOperations.BitwiseNand ||
    operation === BitOperations.BitwiseNor ||
    operation === BitOperations.BitwiseXnor ||
    operation === BitOperations.Mux
  );
}

/** Whether the operation is the multiplexer */
const isMuxOperation = (operation: BitOperation): boolean => operation === BitOperations.Mux;

/** Whether the node shows the Carry row and exposes `carry-out`: `HA` and `FA` (GATES.md) */
export function hasCarryRow(operation: BitOperation): boolean {
  return operation === BitOperations.HalfAdder || operation === BitOperations.FullAdder;
}

/**
 * What the operation's detail row shows (GATES.md, "Half adder"): `HA` and
 * `FA` keep their Carry row even with no value, reading `?`, so the anchored `carry-out` dot
 * never moves; `DIV`'s REMAINDER row appears only with a value; the operations that show no
 * row at all - everything else - are `'none'`. (`detail()` only ever returns a value for
 * these three, so this is the full table, not a defense against other combinations.)
 */
export function detailRowMode(
  operation: BitOperation,
  detail: ComputedValue
): 'value' | 'empty' | 'none' {
  if (hasCarryRow(operation)) {
    return detail !== null ? 'value' : 'empty';
  }
  return operation === BitOperations.Div && detail !== null ? 'value' : 'none';
}

/** The id of the body row the carry dot is anchored to (the anchorRefs key, like `flagAnchorId`) */
export function carryAnchorId(): string {
  return 'carry-row';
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

/** Receivers of the input gates (AND .. XNOR), in order; the node uses the first `inputCount` */
const AND_OR_XOR_INPUTS = ['a', 'b', 'c', 'd', 'e', 'f'].map(label => `input-${label}`);

/**
 * The node's input count, clamped to 2..6 by the model (GATES.md, "What the 4.1 build does"):
 * the dots drawn always match the range `mux` accepts, even on a hand-edited file. A stored
 * count is never rewritten; only the ports the model builds are clamped.
 */
export function clampedInputCount(node: OperationNode): number {
  const count = node.inputCount ?? 2;
  return Math.min(6, Math.max(2, Math.floor(count)));
}

/** The operation's receiver port ids, in order (what `compute` reads) */
function receiverPorts(node: OperationNode): string[] {
  if (isUnaryOperation(node.operation)) return ['input-a'];
  if (hasDynamicInputs(node.operation)) {
    const ports = AND_OR_XOR_INPUTS.slice(0, clampedInputCount(node));
    // the MUX keeps its `select` behind the data ports; `setInputCount` compares port sets and
    // so never drops it (GATES.md, "Multiplexer")
    return isMuxOperation(node.operation) ? [...ports, 'select'] : ports;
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
    output: 'tools.words.nodes.operationPort.product',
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
    output: 'tools.words.nodes.operationPort.highestPlace',
  },
  [BitOperations.Parity]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.oddOrEven',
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

/** The compare, width and sign tooltips */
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

/** The composites' tooltips (GATES.md, section 8 "i18n"); SEL and the carry row read below */
const COMPOSITE_PORT_TOOLTIPS: Partial<
  Record<BitOperation, { a: TranslationKey; b?: TranslationKey; output: TranslationKey }>
> = {
  [BitOperations.HalfAdder]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.sumBits',
  },
  [BitOperations.FullAdder]: {
    a: 'tools.words.nodes.operationPort.firstValue',
    b: 'tools.words.nodes.operationPort.secondValue',
    output: 'tools.words.nodes.operationPort.sumBits',
  },
  [BitOperations.Mux]: {
    a: 'tools.words.nodes.operationPort.value',
    output: 'tools.words.nodes.operationPort.selectedValue',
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
  // the IEEE flags (FLOAT_OPERATION.md, "Flags"): RISC-V's `fflags` marks
  invalid: { mark: 'NV', tooltip: 'tools.words.nodes.operationPort.floatInvalid' },
  'divide-by-zero': { mark: 'DZ', tooltip: 'tools.words.nodes.operationPort.floatDivideByZero' },
  underflow: { mark: 'UF', tooltip: 'tools.words.nodes.operationPort.floatUnderflow' },
  inexact: { mark: 'NX', tooltip: 'tools.words.nodes.operationPort.floatInexact' },
};

/**
 * A float node's `overflow` keeps the integer flag's id and meaning - the result does not fit -
 * with IEEE's mark and tooltip: the mark comes from the operation's family, not from the id
 */
const FLOAT_OVERFLOW = {
  mark: 'OF',
  tooltip: 'tools.words.nodes.operationPort.floatOverflow',
} as const satisfies { mark: string; tooltip: TranslationKey };

/** A flag port's mark and tooltip on `operation` */
function flagPortOf(flag: OperationFlag, operation: BitOperation) {
  return flag === 'overflow' && isFloatOperation(operation) ? FLOAT_OVERFLOW : FLAG_PORTS[flag];
}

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
  return flag === 'divide-by-zero'
    ? 'tools.words.nodes.operationFlag.divideByZero'
    : `tools.words.nodes.operationFlag.${flag}`;
}

/**
 * The flag's mark in the row text; marks stay English like every port label. A float node's
 * `overflow` reads `OF` (FLOAT_OPERATION.md, "Ports")
 */
export function operationFlagMark(flag: OperationFlag, operation: BitOperation): string {
  return flagPortOf(flag, operation).mark;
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
      key:
        FLAG_TOOLTIP_OVERRIDES[node.operation]?.[flag] ?? flagPortOf(flag, node.operation).tooltip,
    },
  }));
}

/** The float compares' ports: the integer compares' tooltips (FLOAT_OPERATION.md, "Tooltips") */
const FLOAT_COMPARE_PORTS: {
  receivers: [label: string, tooltip: TranslationKey][];
  output: TranslationKey;
} = {
  receivers: [
    ['A', COMPARE_PORT_TOOLTIPS.a],
    ['B', COMPARE_PORT_TOOLTIPS.b],
  ],
  output: COMPARE_PORT_TOOLTIPS.output,
};

/**
 * The float operations' receivers (FLOAT_OPERATION.md, "Ports"): a word where the order matters
 * (`VALUE`/`MINUS`, `DIVIDEND`/`DIVISOR`, `ADDEND`), letters where it doesn't, and the tooltips
 * of "Tooltips, per operation"
 */
const FLOAT_PORTS: Record<
  FloatOperation,
  { receivers: [label: string, tooltip: TranslationKey][]; output: TranslationKey }
> = {
  [BitOperations.FloatAdd]: {
    receivers: [
      ['A', 'tools.words.nodes.operationPort.firstValue'],
      ['B', 'tools.words.nodes.operationPort.secondValue'],
    ],
    output: 'tools.words.nodes.operationPort.floatSum',
  },
  [BitOperations.FloatSub]: {
    receivers: [
      ['VALUE', 'tools.words.nodes.operationPort.minuend'],
      ['MINUS', 'tools.words.nodes.operationPort.subtrahend'],
    ],
    output: 'tools.words.nodes.operationPort.floatDifference',
  },
  [BitOperations.FloatMul]: {
    receivers: [
      ['A', 'tools.words.nodes.operationPort.firstValue'],
      ['B', 'tools.words.nodes.operationPort.secondValue'],
    ],
    output: 'tools.words.nodes.operationPort.floatProduct',
  },
  [BitOperations.FloatDiv]: {
    receivers: [
      ['DIVIDEND', 'tools.words.nodes.operationPort.dividend'],
      ['DIVISOR', 'tools.words.nodes.operationPort.divisor'],
    ],
    output: 'tools.words.nodes.operationPort.floatQuotient',
  },
  [BitOperations.FloatSqrt]: {
    receivers: [['A', 'tools.words.nodes.operationPort.value']],
    output: 'tools.words.nodes.operationPort.squareRoot',
  },
  [BitOperations.FloatFma]: {
    receivers: [
      ['A', 'tools.words.nodes.operationPort.firstFactor'],
      ['B', 'tools.words.nodes.operationPort.secondFactor'],
      ['ADDEND', 'tools.words.nodes.operationPort.addend'],
    ],
    output: 'tools.words.nodes.operationPort.fusedResult',
  },
  [BitOperations.FloatNegate]: {
    receivers: [['A', 'tools.words.nodes.operationPort.value']],
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.FloatAbsolute]: {
    receivers: [['A', 'tools.words.nodes.operationPort.value']],
    output: 'tools.words.nodes.operationPort.result',
  },
  [BitOperations.FloatMin]: {
    receivers: [
      ['A', 'tools.words.nodes.operationPort.firstValue'],
      ['B', 'tools.words.nodes.operationPort.secondValue'],
    ],
    output: 'tools.words.nodes.operationPort.theSmaller',
  },
  [BitOperations.FloatMax]: {
    receivers: [
      ['A', 'tools.words.nodes.operationPort.firstValue'],
      ['B', 'tools.words.nodes.operationPort.secondValue'],
    ],
    output: 'tools.words.nodes.operationPort.theLarger',
  },
  // the compares read as `A < B`, so they keep letters as `LT` does
  [BitOperations.FloatEquals]: FLOAT_COMPARE_PORTS,
  [BitOperations.FloatLessThan]: FLOAT_COMPARE_PORTS,
  [BitOperations.FloatLessOrEqual]: FLOAT_COMPARE_PORTS,
  [BitOperations.FloatUnordered]: FLOAT_COMPARE_PORTS,
  [BitOperations.IntToFloat]: {
    receivers: [['A', 'tools.words.nodes.operationPort.integerToConvert']],
    output: 'tools.words.nodes.operationPort.floatOfInteger',
  },
  [BitOperations.FloatToInt]: {
    receivers: [['A', 'tools.words.nodes.operationPort.valueToConvert']],
    output: 'tools.words.nodes.operationPort.truncatedInteger',
  },
  [BitOperations.FloatConvert]: {
    receivers: [['A', 'tools.words.nodes.operationPort.valueToConvert']],
    output: 'tools.words.nodes.operationPort.inTargetFormat',
  },
};

/**
 * A float operation's receivers at the integer positions: one input in the middle, two at 0.35 and
 * 0.65, and `FMA`'s three spread as the full adder's (0.25, 0.55, 0.85). The dot of an operand of
 * the wrong width or format turns red; its tooltip says why, from the values
 * (`floatInvalidDescriptions`)
 */
function floatReceiverDefinitions(operation: FloatOperation): ConnectionPointDefinition[] {
  const ports = floatOperandPorts(operation);
  // the integer operations' own numbers: unary 0.5, binary 0.35 / 0.65, the full adder's formula
  const y = (i: number) =>
    ports.length === 1 ? 0.5 : ports.length === 2 ? [0.35, 0.65][i] : 0.25 + (i / 2) * 0.6;
  return FLOAT_PORTS[operation].receivers.map(([label, key], i) => ({
    id: ports[i],
    type: 'receiver' as const,
    x: 0,
    y: y(i),
    dataType: 'number',
    label,
    description: { key },
  }));
}

/** A float node's format, read from its operands (FLOAT_OPERATION.md, "Format and width") */
function floatResolutionOf(
  node: OperationNode,
  operation: FloatOperation,
  read: (port: string) => ComputedValue
): FloatResolution {
  const operands = new Map(floatOperandPorts(operation).map(port => [port, read(port)]));
  return resolveFloatFormat(operation, node.format, operands);
}

export const operationModel: NodeKindModel<'operation', OperationNode, OperationCreateOptions> = {
  kind: 'operation',

  create({ x, y }, { operation }) {
    // A new shift or rotate starts at amount 1 and a new bit-test at 0, so a new shift is a
    // shift and not a no-op; a 2.0 node has no `amount` and the reader never adds one. A new
    // width operation starts at a target width (16, or 8 for truncate) for the same reason
    const amount = createAmount(operation);
    const targetBits = createTargetBits(operation);
    // A new FCVT converts to binary64: C's float-to-double promotion, and a conversion that shows
    // something (FLOAT_OPERATION.md, "Conversions"); a new FTOI writes 32 bits (`createTargetBits`)
    const targetFormat = operation === BitOperations.FloatConvert ? 'binary64' : null;
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Operation,
      x,
      y,
      operation,
      ...(hasDynamicInputs(operation) && { inputCount: 2 }),
      ...(amount !== null && { amount }),
      ...(targetBits !== null && { targetBits }),
      ...(targetFormat !== null && { targetFormat }),
    };
  },

  ports(node) {
    const definitions: ConnectionPointDefinition[] = [];
    const operation = node.operation;
    // The per-operation tooltips (spec "Tooltips, per operation"); everything unlisted says Result
    const tooltips =
      ARITHMETIC_PORT_TOOLTIPS[operation] ??
      BITS_PORT_TOOLTIPS[operation] ??
      COMPARE_WIDTH_PORT_TOOLTIPS[operation] ??
      COMPOSITE_PORT_TOOLTIPS[operation];
    const result: ConnectionPointDefinition['description'] = {
      key: isFloatOperation(operation)
        ? FLOAT_PORTS[operation].output
        : (tooltips?.output ?? 'tools.words.nodes.operationPort.result'),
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
    // The composites' second output rides the Carry row exactly as a flag port rides its option
    // row (GATES.md, "What a composite is in the model"): anchored, no label of its own
    if (hasCarryRow(operation)) {
      definitions.push({
        id: CARRY_OUT_PORT,
        type: 'transmitter',
        x: 1,
        y: 0.5, // until the row is measured, and in the export: beside the sum dot
        positionMode: 'anchor',
        anchorId: carryAnchorId(),
        anchorAlign: null,
        anchorVerticalAlign: 'center',
        dataType: 'number',
        description: { key: 'tools.words.nodes.operationPort.carryOutBits' },
      });
    }

    // The float operations' receivers (FLOAT_OPERATION.md, "Ports")
    if (isFloatOperation(operation)) {
      definitions.push(...floatReceiverDefinitions(operation));
    }
    // Unary operations (NOT, negate, absolute, counting, width and sign) have one input
    else if (isUnaryOperation(operation)) {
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
    // Operations with dynamic input count: the input gates, and the `mux` with its data ports
    // and `select` (GATES.md, "Multiplexer")
    else if (hasDynamicInputs(operation)) {
      const inputCount = clampedInputCount(node);
      const mux = isMuxOperation(operation);
      // all the MUX's dots, SEL included, spread by AND's formula for `inputCount + 1` inputs
      const spread = mux ? inputCount + 1 : inputCount;
      const spreadY = (i: number) => 0.25 + (i / (spread - 1)) * 0.6; // Distribute evenly from 0.2 to 0.8

      for (let i = 0; i < inputCount; i++) {
        const letterId = numberToAZBase(i + 1, { letterCase: 'lower' });

        definitions.push({
          id: `input-${letterId}`,
          type: 'receiver',
          x: 0,
          y: spreadY(i),
          dataType: 'number',
          // a mux picks by number, so its data inputs are labelled `0` .. `5`
          label: mux ? String(i) : letterId.toUpperCase(),
          description: {
            key: mux
              ? 'tools.words.nodes.operationPort.muxInput'
              : 'tools.words.nodes.operationPort.value',
          },
        });
      }
      if (mux) {
        definitions.push({
          id: 'select',
          type: 'receiver',
          x: 0,
          y: spreadY(inputCount), // the lowest dot
          dataType: 'number',
          label: 'SEL',
          description: { key: 'tools.words.nodes.operationPort.muxSelect' },
          invalidDescription: { key: 'tools.words.nodes.operationInvalid.noSuchInput' },
        });
      }
    }
    // The half and full adder (GATES.md): A and B at the two-input positions, FA spreading
    // A / B / CIN by AND's formula for three inputs; `CIN` names a role, so it is a word label
    else if (hasCarryRow(operation)) {
      const three = operation === BitOperations.FullAdder;
      const spreadY = (i: number) => 0.25 + (i / 2) * 0.6;
      const cin: [string, string, TranslationKey] = [
        'carry-in',
        'CIN',
        'tools.words.nodes.operationPort.carryInBits',
      ];
      const receivers: [string, string, TranslationKey][] = [
        ['input-a', 'A', 'tools.words.nodes.operationPort.firstValue'],
        ['input-b', 'B', 'tools.words.nodes.operationPort.secondValue'],
        ...(three ? [cin] : []),
      ];
      receivers.forEach(([id, label, key], i) =>
        definitions.push({
          id,
          type: 'receiver',
          x: 0,
          y: three ? spreadY(i) : 0.35 + i * 0.3,
          dataType: 'number',
          label,
          description: { key },
        })
      );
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

  compute(node, inputs) {
    const { value, flags, extra } = computeOperation(node, inputs);
    const entries: [string, ComputedValue][] = [['output', value]];
    for (const flag of flagsFor(node)) {
      // A flag is a 1-bit unsigned value; with no result the flag ports carry nothing
      entries.push([flag, value === null ? null : flagPortValue(flags?.[flag])]);
    }
    if (extra) {
      // The composites' `carry-out` (GATES.md); like a flag, it carries nothing without a result
      entries.push(...Object.entries(extra));
    }
    return entries;
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },

  detail(node, ports) {
    // DIV shows its remainder under the quotient: integer division drops the fraction, and the
    // body says what was dropped (`2 / 84` reads `0`, remainder `2`)
    if (node.operation === BitOperations.Div) {
      if (!ports?.get('output')) return null;
      return mod(ports.get('input-a') ?? null, ports.get('input-b') ?? null).value;
    }
    // `HA` and `FA` show their carry under the sum, in the same row style (GATES.md, "Half
    // adder"): the value of the anchored `carry-out` port
    if (hasCarryRow(node.operation)) {
      return ports?.get(CARRY_OUT_PORT) ?? null;
    }
    return null;
  },

  invalidPorts(node, { portValues }) {
    const ports = portValues.get(node.id);
    const at = (port: string): ComputedValue => {
      const value = ports?.get(port);
      return value === undefined ? null : value;
    };
    // A float operand of the wrong width or format, or A with no format on Auto: its dot is red
    // and there is no result (FLOAT_OPERATION.md, "Invalid and empty")
    if (isFloatOperation(node.operation)) {
      return [...floatResolutionOf(node, node.operation, at).issues.keys()];
    }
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
      // `mux` with SEL at or past the number of data inputs: invalid, SEL's dot red, no result
      // (GATES.md, "Multiplexer"); the unselected inputs play no part
      case BitOperations.Mux: {
        const sel = at('select');
        if (sel === null) return [];
        const index = sel.value & ((1n << BigInt(sel.bits)) - 1n);
        return index >= BigInt(clampedInputCount(node)) ? ['select'] : [];
      }
      default:
        return [];
    }
  },

  invalidReason(node, port, { portValues }) {
    // A float operand's reason is in the values that arrive; the rest have one each, on the port
    return isFloatOperation(node.operation)
      ? floatInvalidDescriptions(node, portValues.get(node.id)).get(port)
      : operationModel.ports(node).find(def => def.id === port)?.invalidDescription;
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

/**
 * The target-width control's state for a width operation and for `FTOI` (its integer width);
 * `null` for every other operation
 */
export function targetWidthControlFor(
  node: OperationNode,
  ports: PortValues | undefined
): TargetWidthControlState | null {
  if (!hasTargetWidthPicker(node.operation)) return null;
  return {
    target: targetWidthOf(node.targetBits),
    aBits: ports?.get('input-a')?.bits ?? null,
  };
}

/** Hand the node's ports to its operation's pure function (the math is in `operations.ts`) */
function computeOperation(node: OperationNode, inputs: NodeInputs): OperationOutcome {
  // A node of an unknown operation (which the schema refuses) computes nothing, as in 2.0
  const compute = operationFunctions[node.operation];
  if (!compute) return { value: null };
  const operands: OperationOperands = {
    a: inputs.value('input-a'),
    b: inputs.value('input-b'),
    inputs: receiverPorts(node)
      .map(port => inputs.value(port))
      .filter((value): value is NonNullable<ComputedValue> => value !== null),
    wrap: node.wrap === true,
    amount: node.amount,
    targetBits: node.targetBits,
    // A value can only arrive over a wire, so either mark means `input-b` is connected
    bConnected: inputs.source('input-b') !== undefined || inputs.value('input-b') !== null,
    // The composites' operands (GATES.md): the full adder's carry-in, the mux's SEL and its data
    // inputs by position, gaps kept — the picked slot being empty is what decides the value
    cin: inputs.value('carry-in'),
    select: inputs.value('select'),
    data: isMuxOperation(node.operation)
      ? AND_OR_XOR_INPUTS.slice(0, clampedInputCount(node)).map(port => inputs.value(port))
      : [],
    // FMA's ADDEND, and the format and rounding a float operation computes in
    c: inputs.value('input-c'),
    float: isFloatOperation(node.operation)
      ? floatSettingOf(
          floatResolutionOf(node, node.operation, port => inputs.value(port)),
          node.rounding
        )
      : null,
    // the conversions' targets: FCVT's format, FTOI's sign (its width is `targetBits`)
    targetFormat: node.targetFormat,
    unsigned: node.unsigned,
  };
  return compute(operands);
}

/** What the body's format control shows (FLOAT_OPERATION.md, "Format and width") */
export interface FloatFormatControlState {
  /** The stored format; `null` is Auto */
  stored: FloatFormatName | null;
  /** The format Auto resolves to (`Auto · binary32`); `null` while unresolved or with none */
  auto: FloatFormatName | null;
  /**
   * `ITOF` on Auto with an integer whose width has no format (1, 512, 1024 bits): that width, for
   * "Auto (none for 1024 bits)"; `null` otherwise. The other operations turn A's dot red instead
   */
  autoNoneBits: number | null;
  /** A's width, to mute the formats that don't fit it; `null` with no value on A, and on `ITOF` */
  aBits: number | null;
}

/** The format control's state of a float operation; `null` for every other operation */
export function floatFormatControlFor(
  node: OperationNode,
  ports: PortValues | undefined
): FloatFormatControlState | null {
  if (!isFloatOperation(node.operation)) return null;
  const a = ports?.get('input-a') ?? null;
  // ITOF reads an integer: Auto is its width's format, whatever tag it carries
  const byWidth = node.operation === BitOperations.IntToFloat;
  const auto =
    a === null
      ? null
      : a.float && !byWidth
        ? FLOAT_FORMATS[a.float]
        : autoFloatFormatForBits(a.bits);
  return {
    stored: node.format ?? null,
    auto: auto?.name ?? null,
    autoNoneBits: byWidth && a !== null && auto === null ? a.bits : null,
    // an integer of any width fits ITOF, so it mutes no format
    aBits: byWidth ? null : (a?.bits ?? null),
  };
}

/**
 * The red dots' tooltips of a float node, by port id: why each operand can't be read in the
 * node's format ("A 16-bit value; binary32 is 32 bits"). The model's ports carry no
 * `invalidDescription` for them, since the text depends on the values that arrive.
 */
export function floatInvalidDescriptions(
  node: OperationNode,
  ports: PortValues | undefined
): Map<string, PortDescription> {
  const descriptions = new Map<string, PortDescription>();
  if (!isFloatOperation(node.operation)) return descriptions;
  const resolution = floatResolutionOf(node, node.operation, port => ports?.get(port) ?? null);
  for (const [port, issue] of resolution.issues) {
    descriptions.set(port, floatIssueDescription(issue));
  }
  return descriptions;
}

/** The flag's plain-English word in the copy text (models do not translate) */
const FLAG_COPY_WORDS: Record<OperationFlag, string> = {
  carry: 'Carry',
  borrow: 'Borrow',
  overflow: 'Overflow',
  invalid: 'Invalid',
  'divide-by-zero': 'Divide by zero',
  underflow: 'Underflow',
  inexact: 'Inexact',
};

/**
 * "Copy all values" of an operation: `Value: <v>` the body shows, plus the `HA` / `FA` carry line
 * and one line per flag that is switched on, with its value on the dot; `null` without a result
 * (OPERATION.md, "More menu, copy text, export"; GATES.md, "Half adder").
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
  // A float result copies the text the body shows, without the `≈`: the shortest text reads back
  // to the same bits, so the line names the value exactly (FLOAT_OPERATION.md, "More menu")
  const shown =
    value.float !== undefined
      ? floatText(pattern, FLOAT_FORMATS[value.float]).text
      : value.signed && (pattern & top) !== 0n
        ? pattern - (mask + 1n)
        : pattern;
  const lines = [`Value: ${shown}`];
  // `HA` and `FA` copy the Carry row under the sum, as the flag lines below do (GATES.md,
  // "Half adder"); the carry is unsigned, so its pattern is the number
  if (hasCarryRow(node.operation)) {
    const carry = ports?.get(CARRY_OUT_PORT);
    if (carry !== null && carry !== undefined) {
      lines.push(`${FLAG_COPY_WORDS.carry}: ${carry.value & ((1n << BigInt(carry.bits)) - 1n)}`);
    }
  }
  for (const flag of flagsFor(node)) {
    lines.push(`${FLAG_COPY_WORDS[flag]}: ${ports?.get(flag)?.value === 1n ? 1 : 0}`);
  }
  return lines.join('\n');
}
