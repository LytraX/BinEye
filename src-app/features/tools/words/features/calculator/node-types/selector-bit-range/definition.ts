import { SelectorNode } from '../../nodes/selector/selector-node';
import { KIND_LOOKS } from '../kind-looks';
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
    ...KIND_LOOKS['selector.bit-range'],
  },
};
