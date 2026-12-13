import { LuLink } from 'react-icons/lu';
import { NumberNode as NumberNodeComponent } from '../../nodes/number/number-node';
import { NumberNodeMoreMenu } from '../../nodes/number/number-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { NumberCreateOptions, numberModel, NumberNode } from './model';

/** Number and Number Link (a Number with `refId`: a variant, not its own kind) */
export const numberDefinition: NodeKindDefinition<'number', NumberNode, NumberCreateOptions> = {
  ...numberModel,
  view: {
    component: NumberNodeComponent,
    titleKey: NODE_TITLE_KEYS.number,
    colorToken: 'number',
    nodeColorToken: node => (node.refId ? 'numberLink' : 'number'),
    moreMenu: NumberNodeMoreMenu,
    minSize: { width: 200, height: 149 },
  },
  palette: [
    {
      group: 'number',
      order: 0,
      labelKey: 'tools.words.nodes.number',
      options: () => ({ refId: null }),
    },
    {
      variant: 'link',
      group: 'number',
      order: 1,
      labelKey: 'tools.words.nodes.numberLink',
      colorToken: 'numberLink',
      mark: LuLink,
      numberSheet: true,
      options: sheetId => ({ refId: sheetId }),
    },
  ],
};
