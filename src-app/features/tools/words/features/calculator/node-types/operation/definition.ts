import { OperatorNode } from '../../nodes/operator/operator-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  OperationCreateOptions,
  operationCopyText,
  operationModel,
  OperationNode,
} from '@shared/tools/words/node-types/operation/model';
import { operationColor } from './palette';

export const operationDefinition: NodeKindDefinition<
  'operation',
  OperationNode,
  OperationCreateOptions
> = {
  ...operationModel,
  copyText: operationCopyText,
  view: {
    component: OperatorNode,
    titleKey: NODE_TITLE_KEYS.operation,
    ...KIND_LOOKS.operation,
    nodeColorToken: node => operationColor(node.operation),
    // the monitors' menu: Copy All Values (we have `copyText`), Remove; no formats section here
    moreMenu: MonitorNodeMoreMenu,
  },
};
