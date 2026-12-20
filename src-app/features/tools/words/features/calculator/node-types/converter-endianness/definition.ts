import { ConverterNode } from '../../nodes/converter/converter-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  endiannessConverterModel,
  EndiannessConverterNode,
  endiannessCopyText,
} from '@shared/tools/words/node-types/converter-endianness/model';

export const endiannessConverterDefinition: NodeKindDefinition<
  'converter.endianness',
  EndiannessConverterNode,
  void
> = {
  ...endiannessConverterModel,
  view: {
    component: ConverterNode,
    titleKey: NODE_TITLE_KEYS['converter.endianness'],
    ...KIND_LOOKS['converter.endianness'],
    // Copy All Values and Remove: the monitors' menu (it adds formats only for Number monitors)
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: endiannessCopyText,
};
