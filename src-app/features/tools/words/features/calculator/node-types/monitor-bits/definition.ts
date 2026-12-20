import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  bitsMonitorCopyText,
  bitsMonitorModel,
  BitsMonitorNode,
} from '@shared/tools/words/node-types/monitor-bits/model';

/** The node shows its input's bits as a read-only Bits Mapper grid */
export const bitsMonitorDefinition: NodeKindDefinition<'monitor.bits', BitsMonitorNode, void> = {
  ...bitsMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.bits'],
    ...KIND_LOOKS['monitor.bits'],
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: bitsMonitorCopyText,
};
