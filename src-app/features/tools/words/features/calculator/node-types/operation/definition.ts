import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { OperatorNode } from '../../nodes/operator/operator-node';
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

/** The operations by menu, in toolbar order; entries are ordered within their group */
const OPERATION_MENUS: [group: PaletteGroup, operations: BitOperation[]][] = [
  // Logic: AND, OR, XOR, NOT
  [
    'operation-logic',
    [
      BitOperations.BitwiseAnd,
      BitOperations.BitwiseOr,
      BitOperations.BitwiseXor,
      BitOperations.BitwiseNot,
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
    operations.map(
      (operation, order): PaletteItem<OperationCreateOptions> => ({
        group,
        order,
        labelKey: operationLabelKey(operation),
        nameKey: operationNameKey(operation),
        options: () => ({ operation }),
      })
    )
  ),
};
