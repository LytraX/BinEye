import { SelectorNode } from '../../nodes/selector/selector-node';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  bitRangeSelectorModel,
  BitRangeSelectorNode,
} from '@shared/tools/words/node-types/selector-bit-range/model';

export const bitRangeSelectorDefinition: NodeKindDefinition<
  'selector.bit-range',
  BitRangeSelectorNode,
  void
> = {
  ...bitRangeSelectorModel,
  view: {
    component: SelectorNode,
    titleKey: NODE_TITLE_KEYS['selector.bit-range'],
    ...KIND_LOOKS['selector.bit-range'],
  },
};
