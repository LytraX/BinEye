import { SelectorNode } from '../../nodes/selector/selector-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  integerWordsSelectorModel,
  IntegerWordsSelectorNode,
} from '@shared/tools/words/node-types/selector-integer-words/model';

export const integerWordsSelectorDefinition: NodeKindDefinition<
  'selector.integer-words',
  IntegerWordsSelectorNode,
  void
> = {
  ...integerWordsSelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.integer-words'],
    ...KIND_LOOKS['selector.integer-words'],
  },
};
