import { NumberNode as NumberNodeComponent } from '../../nodes/number/number-node';
import { NumberNodeMoreMenu } from '../../nodes/number/number-node-more-menu';
import type { NodeKindDefinition } from '../types';
import { numberExportContent } from './export';
import { NumberCreateOptions, numberModel, NumberNode } from './model';

/** Number and Number Link (a Number with `refId`: a variant, not its own kind) */
export const numberDefinition: NodeKindDefinition<'number', NumberNode, NumberCreateOptions> = {
  ...numberModel,
  view: {
    component: NumberNodeComponent,
    titleKey: 'tools.words.nodes.number',
    colorToken: 'numberAtomic',
    nodeColorToken: node => (node.refId ? 'numberReference' : 'numberAtomic'),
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
      group: 'number',
      order: 1,
      labelKey: 'tools.words.nodes.numberLink',
      colorToken: 'numberReference',
      numberSheet: true,
      options: sheetId => ({ refId: sheetId }),
    },
  ],
  exportContent: numberExportContent,
};
