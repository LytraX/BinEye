import { SelectorNode } from '../../nodes/selector/selector-node';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { integerWordsSelectorModel, IntegerWordsSelectorNode } from './model';

export const integerWordsSelectorDefinition: NodeKindDefinition<
  'selector.integer-words',
  IntegerWordsSelectorNode,
  void
> = {
  ...integerWordsSelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.integer-words'],
    colorToken: 'selector',
    minSize: { width: 280, height: 84 },
  },
  palette: [
    {
      group: 'selector',
      order: 0,
      labelKey: 'tools.words.nodes.selectorIntegerWords',
      options: () => undefined,
    },
  ],
};
