import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { OperatorNode } from '../../nodes/operator/operator-node';
import type { NodeKindDefinition, PaletteGroup, PaletteItem } from '../types';
import {
  OperationCreateOptions,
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
  // Bits: <<, >>, >>>
  [
    'operation-bits',
    [BitOperations.ShiftLeft, BitOperations.ShiftRight, BitOperations.ShiftRightUnsigned],
  ],
];

export const operationDefinition: NodeKindDefinition<
  'operation',
  OperationNode,
  OperationCreateOptions
> = {
  ...operationModel,
  view: {
    component: OperatorNode,
    titleKey: 'tools.words.nodes.operation',
    colorToken: 'operationBitwise',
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
