import { ConverterNode } from '../../nodes/converter/converter-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { endiannessConverterModel, EndiannessConverterNode, endiannessCopyText } from './model';

export const endiannessConverterDefinition: NodeKindDefinition<
  'converter.endianness',
  EndiannessConverterNode,
  void
> = {
  ...endiannessConverterModel,
  view: {
    component: ConverterNode,
    titleKey: NODE_TITLE_KEYS['converter.endianness'],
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
      aliasesKey: 'tools.words.nodes.aliases.endianness',
      options: () => undefined,
    },
  ],
  copyText: endiannessCopyText,
};
