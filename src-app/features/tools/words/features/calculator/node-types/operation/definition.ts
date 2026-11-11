import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { OperatorNode } from '../../nodes/operator/operator-node';
import { gateIconKind, gateMenuIcon } from '../../nodes/operator/gate-icon';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition, PaletteGroup, PaletteItem } from '../types';
import {
  OperationCreateOptions,
  operationCopyText,
  operationLabelKey,
  operationModel,
  operationNameKey,
  OperationNode,
} from './model';

/**
 * The Float menu's groups, in order (FLOAT_OPERATION.md, "The palette"): the arithmetic, the
 * compares and the conversions. A divider stands before the first entry of every group but the
 * first (`dividerBefore`, as the Logic menu sets its composites apart)
 */
const FLOAT_MENU_GROUPS: BitOperation[][] = [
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

/** The Float menu entries a divider stands before: each group's first but the menu's first */
const FLOAT_MENU_DIVIDERS: readonly BitOperation[] = FLOAT_MENU_GROUPS.slice(1).map(
  group => group[0]
);

/** The operations by menu, in toolbar order; entries are ordered within their group */
const OPERATION_MENUS: [group: PaletteGroup, operations: BitOperation[]][] = [
  // Logic: AND, OR, XOR, NOT, then NAND, NOR, XNOR (GATES.md, "The new gates"), then a divider
  // and the three composites (GATES.md, "Menus and toolbar", the approved `79f1-menus-100.png`)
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
  // Float: the arithmetic, then the compares and the conversions, each group after a divider
  // (FLOAT_OPERATION.md, "The palette")
  ['operation-float', FLOAT_MENU_GROUPS.flat()],
];

export const operationDefinition: NodeKindDefinition<
  'operation',
  OperationNode,
  OperationCreateOptions
> = {
  ...operationModel,
  copyText: operationCopyText,
  view: {
    component: OperatorNode,
    titleKey: 'tools.words.nodes.operation',
    colorToken: 'operationBitwise',
    // the monitors' menu: Copy All Values (we have `copyText`), Remove; no formats section here
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 360, height: 146 },
  },
  palette: OPERATION_MENUS.flatMap(([group, operations]) =>
    operations.map((operation, order): PaletteItem<OperationCreateOptions> => {
      // Icons on the seven gates, the shifts, the rotates and the three composites; every other
      // entry takes the chip of its mnemonic (GATES.md, "Menus and toolbar")
      const iconKind = gateIconKind(operation);
      return {
        group,
        order,
        labelKey: operationLabelKey(operation),
        nameKey: operationNameKey(operation),
        icon: iconKind ? gateMenuIcon(iconKind) : undefined,
        // the Logic menu's divider sits before the first composite, as in 79f1-menus-100.png
        ...(group === 'operation-logic' &&
          operation === BitOperations.HalfAdder && { dividerBefore: true }),
        // the Float menu's dividers sit before the compares and the conversions
        ...(group === 'operation-float' &&
          FLOAT_MENU_DIVIDERS.includes(operation) && { dividerBefore: true }),
        options: () => ({ operation }),
      };
    })
  ),
};
