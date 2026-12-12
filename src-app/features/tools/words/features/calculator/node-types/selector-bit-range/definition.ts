import { SelectorNode } from '../../nodes/selector/selector-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { bitRangeSelectorModel, BitRangeSelectorNode } from './model';

export const bitRangeSelectorDefinition: NodeKindDefinition<
  'selector.bit-range',
  BitRangeSelectorNode,
  void
> = {
  ...bitRangeSelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.bit-range'],
    colorToken: 'selector',
    minSize: { width: 280, height: 176 },
  },
  palette: [
    {
      group: 'selector',
      order: 2,
      labelKey: 'tools.words.nodes.selectorBitRange',
      options: () => undefined,
    },
  ],
};
