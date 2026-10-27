import { SelectorNode } from '../../nodes/selector/selector-node';
import type { NodeKindDefinition } from '../types';
import { bitRangeSelectorModel, BitRangeSelectorNode } from './model';

/** Not in the toolbar yet (its menu item was never enabled); documents can hold one */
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
    minSize: { width: 280, height: 260 },
  },
  exportContent: {
    bodyHeight() {
      return 60;
    },

    render() {
      return '';
    },
  },
};
