import { SelectorNode } from '../../nodes/selector/selector-node';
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
    titleKey: 'tools.words.nodes.selectorBitRange',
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
