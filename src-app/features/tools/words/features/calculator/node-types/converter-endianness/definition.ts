import { ConverterNode } from '../../nodes/converter/converter-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition } from '../types';
import {
  endiannessConverterModel,
  EndiannessConverterNode,
  endiannessCopyText,
  ENDIANNESS_BYTES_PER_LINE,
} from './model';

/** Estimated height of one hex line (and the gap after it) */
const LINE_HEIGHT = 18;

export const endiannessConverterDefinition: NodeKindDefinition<
  'converter.endianness',
  EndiannessConverterNode,
  void
> = {
  ...endiannessConverterModel,
  view: {
    component: ConverterNode,
    titleKey: 'tools.words.nodes.converterEndianness',
    colorToken: 'converter',
    // Copy All Values and Remove: the monitors' menu (it adds formats only for Number monitors)
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 240, height: 84 },
  },
  palette: [
    {
      group: 'converter',
      order: 0,
      labelKey: 'tools.words.nodes.converterEndianness',
      options: () => undefined,
    },
  ],
  exportContent: {
    width() {
      return 240;
    },

    bodyHeight(_node, _width, value) {
      if (!value) return 60;
      // Two rows of 8 bytes per line, plus the padding
      const lines = Math.ceil(value.bits / 8 / ENDIANNESS_BYTES_PER_LINE);
      return 2 * lines * LINE_HEIGHT + 30;
    },

    render() {
      // The frame, title and dots only; the two rows are not drawn yet (Phase C)
      return '';
    },
  },
  copyText: endiannessCopyText,
};
