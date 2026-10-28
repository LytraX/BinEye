import { SelectorNode } from '../../nodes/selector/selector-node';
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
    titleKey: 'tools.words.nodes.selectorIntegerWords',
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
