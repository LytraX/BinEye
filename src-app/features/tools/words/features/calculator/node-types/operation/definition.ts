import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
import { OperatorNode } from '../../nodes/operator/operator-node';
import type { NodeKindDefinition, PaletteItem } from '../types';
import { operationExportContent } from './export';
import { OperationCreateOptions, operationLabelKey, operationModel, OperationNode } from './model';

/** Toolbar order */
const OPERATIONS: BitOperation[] = [
  BitOperations.BitwiseAnd,
  BitOperations.BitwiseOr,
  BitOperations.BitwiseXor,
  BitOperations.BitwiseNot,
  BitOperations.ShiftLeft,
  BitOperations.ShiftRight,
  BitOperations.ShiftRightUnsigned,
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
  palette: OPERATIONS.map(
    (operation, order): PaletteItem<OperationCreateOptions> => ({
      group: 'operation',
      order,
      labelKey: operationLabelKey(operation),
      options: () => ({ operation }),
    })
  ),
  exportContent: operationExportContent,
};
