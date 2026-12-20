import { NumberNode as NumberNodeComponent } from '../../nodes/number/number-node';
import { NumberNodeMoreMenu } from '../../nodes/number/number-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  NumberCreateOptions,
  numberModel,
  NumberNode,
} from '@shared/tools/words/node-types/number/model';

/** Number and Number Link (a Number with `refId`: a variant, not its own kind) */
export const numberDefinition: NodeKindDefinition<'number', NumberNode, NumberCreateOptions> = {
  ...numberModel,
  view: {
    component: NumberNodeComponent,
    titleKey: NODE_TITLE_KEYS.number,
    ...KIND_LOOKS.number,
    nodeColorToken: node => (node.refId ? 'numberLink' : 'number'),
    moreMenu: NumberNodeMoreMenu,
  },
};
