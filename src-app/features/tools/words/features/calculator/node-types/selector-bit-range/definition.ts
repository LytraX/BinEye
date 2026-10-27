import { SelectorNode } from '../../nodes/selector/selector-node';
import type { NodeKindDefinition } from '../types';
import { bitRangeSelectorModel, BitRangeSelectorNode, bitRanges } from './model';

// Estimated body layout of an unmeasured node (Phase C measures it): the column titles, a row
// per range, the "Add range" button and the padding
const EXPORT_ROWS_TOP = 30;
const EXPORT_ROW_HEIGHT = 38;
const EXPORT_ADD_BUTTON = 44;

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
  exportContent: {
    width() {
      return 280;
    },

    bodyHeight(node) {
      return EXPORT_ROWS_TOP + bitRanges(node).length * EXPORT_ROW_HEIGHT + EXPORT_ADD_BUTTON;
    },

    render() {
      // The frame, title and labelled ports only; the rows are not drawn yet (Phase C)
      return '';
    },
  },
};
