/**
 * The operations in the sidebar: their groups, in order, with each one's colour and the other words
 * it's found by. Plain TypeScript (the icons are React's only part), for palette.ts.
 */
import type { TranslationKey } from '@i18n';
import { BitOperation, BitOperations } from '@shared/domain/blocks';
import { gateIconKind, gateMenuIcon } from '../../nodes/operator/gate-icon';
import type { NodeColorToken } from '@shared/tools/words/node-types/node-colors';
import type { PaletteGroup, PaletteItem } from '../types';
import {
  OperationCreateOptions,
  operationDescriptionKey,
  operationLabelKey,
  operationNameKey,
} from '@shared/tools/words/node-types/operation/model';

/** A group's colour: what works on the bits themselves, and what reads them as a number */
const GROUP_COLORS = {
  'operation-logic': 'bits',
  'operation-bits': 'bits',
  'operation-math': 'math',
  'operation-compare': 'math',
  'operation-width': 'math',
  'operation-float': 'math',
} as const satisfies Partial<Record<PaletteGroup, NodeColorToken>>;

type OperationGroup = keyof typeof GROUP_COLORS;

/**
 * The Float group's parts, in order (FLOAT_OPERATION.md, "The palette"): the arithmetic, the
 * compares and the conversions. A thin line stands before the first entry of every part but the
 * first (`dividerBefore`, as Logic sets its composites apart)
 */
const FLOAT_PARTS: BitOperation[][] = [
  [
    BitOperations.FloatAdd,
    BitOperations.FloatSub,
    BitOperations.FloatMul,
    BitOperations.FloatDiv,
    BitOperations.FloatSqrt,
    BitOperations.FloatFma,
    BitOperations.FloatNegate,
    BitOperations.FloatAbsolute,
    BitOperations.FloatMin,
    BitOperations.FloatMax,
  ],
  [
    BitOperations.FloatEquals,
    BitOperations.FloatLessThan,
    BitOperations.FloatLessOrEqual,
    BitOperations.FloatUnordered,
  ],
  [BitOperations.IntToFloat, BitOperations.FloatToInt, BitOperations.FloatConvert],
];

/** The Float entries a thin line stands before: each part's first but the group's first */
const FLOAT_DIVIDERS: readonly BitOperation[] = FLOAT_PARTS.slice(1).map(group => group[0]);

/** The operations by the sidebar's group, in its order */
const OPERATION_GROUPS: [group: OperationGroup, operations: BitOperation[]][] = [
  // Logic: AND, OR, XOR, NOT, then NAND, NOR, XNOR (GATES.md, "The new gates"), then a thin
  // line and the three composites (GATES.md, "The sidebar")
  [
    'operation-logic',
    [
      BitOperations.BitwiseAnd,
      BitOperations.BitwiseOr,
      BitOperations.BitwiseXor,
      BitOperations.BitwiseNot,
      BitOperations.BitwiseNand,
      BitOperations.BitwiseNor,
      BitOperations.BitwiseXnor,
      BitOperations.HalfAdder,
      BitOperations.FullAdder,
      BitOperations.Mux,
    ],
  ],
  // Math: + - * / % neg abs min max (OPERATION.md, "The palette")
  [
    'operation-math',
    [
      BitOperations.Add,
      BitOperations.Sub,
      BitOperations.Mul,
      BitOperations.Div,
      BitOperations.Mod,
      BitOperations.Negate,
      BitOperations.Absolute,
      BitOperations.Min,
      BitOperations.Max,
    ],
  ],
  // Bits: << >> >>> ROL ROR POPCNT CLZ CTZ MSB PARITY BIT (OPERATION.md, "The palette")
  [
    'operation-bits',
    [
      BitOperations.ShiftLeft,
      BitOperations.ShiftRight,
      BitOperations.ShiftRightUnsigned,
      BitOperations.RotateLeft,
      BitOperations.RotateRight,
      BitOperations.Popcount,
      BitOperations.LeadingZeros,
      BitOperations.TrailingZeros,
      BitOperations.HighestBit,
      BitOperations.Parity,
      BitOperations.BitTest,
    ],
  ],
  // Compare: EQ NE LT LE; no greater-than, swap A and B (OPERATION.md, "The palette")
  [
    'operation-compare',
    [
      BitOperations.Equals,
      BitOperations.NotEquals,
      BitOperations.LessThan,
      BitOperations.LessOrEqual,
    ],
  ],
  // Width: SEXT ZEXT TRUNC RESIZE SIGNED UNSIGNED; the target width is set on the node
  [
    'operation-width',
    [
      BitOperations.SignExtend,
      BitOperations.ZeroExtend,
      BitOperations.Truncate,
      BitOperations.Resize,
      BitOperations.AsSigned,
      BitOperations.AsUnsigned,
    ],
  ],
  // Float: the arithmetic, then the compares and the conversions, each part after a thin line
  // (FLOAT_OPERATION.md, "The palette")
  ['operation-float', FLOAT_PARTS.flat()],
];

const OPERATION_COLORS: ReadonlyMap<BitOperation, NodeColorToken> = new Map(
  OPERATION_GROUPS.flatMap(([group, operations]) =>
    operations.map(operation => [operation, GROUP_COLORS[group]] as const)
  )
);

/** The operations with other words to be found by than their name and mnemonic (`nodes.aliases`) */
const ALIASED = [
  BitOperations.Add,
  BitOperations.Sub,
  BitOperations.Mul,
  BitOperations.Div,
  BitOperations.Mod,
  BitOperations.BitwiseAnd,
  BitOperations.BitwiseOr,
  BitOperations.BitwiseXor,
  BitOperations.BitwiseNot,
  BitOperations.ShiftLeft,
  BitOperations.ShiftRight,
  BitOperations.ShiftRightUnsigned,
  BitOperations.Equals,
  BitOperations.NotEquals,
  BitOperations.LessThan,
  BitOperations.LessOrEqual,
  BitOperations.FloatAdd,
  BitOperations.FloatSub,
  BitOperations.FloatMul,
  BitOperations.FloatDiv,
] as const;

function operationAliasesKey(operation: BitOperation): TranslationKey | undefined {
  const aliased = ALIASED.find(o => o === operation);
  return aliased && `tools.words.nodes.aliases.${aliased}`;
}

/** An operation's colour: its group's */
export function operationColor(operation: BitOperation): NodeColorToken {
  return OPERATION_COLORS.get(operation) ?? 'math';
}

export const OPERATION_PALETTE: PaletteItem<OperationCreateOptions>[] = OPERATION_GROUPS.flatMap(
  ([group, operations]) =>
    operations.map((operation, order): PaletteItem<OperationCreateOptions> => {
      // Icons on the seven gates, the shifts, the rotates and the three composites; every other
      // entry takes the chip of its mnemonic (GATES.md, "The sidebar")
      const iconKind = gateIconKind(operation);
      return {
        variant: operation,
        group,
        order,
        labelKey: operationLabelKey(operation),
        nameKey: operationNameKey(operation),
        descriptionKey: operationDescriptionKey(operation),
        aliasesKey: operationAliasesKey(operation),
        colorToken: GROUP_COLORS[group],
        icon: iconKind ? gateMenuIcon(iconKind) : undefined,
        // Logic's thin line goes before the first composite
        ...(group === 'operation-logic' &&
          operation === BitOperations.HalfAdder && { dividerBefore: true }),
        // Float's thin lines go before the compares and the conversions
        ...(group === 'operation-float' &&
          FLOAT_DIVIDERS.includes(operation) && { dividerBefore: true }),
        options: () => ({ operation }),
      };
    })
);
