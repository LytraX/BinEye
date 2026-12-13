import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MONITOR_ICONS } from '../../nodes/monitor/monitor-icon';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { bitsMonitorCopyText, bitsMonitorModel, BitsMonitorNode } from './model';

/** The node shows its input's bits as a read-only Bits Mapper grid */
export const bitsMonitorDefinition: NodeKindDefinition<'monitor.bits', BitsMonitorNode, void> = {
  ...bitsMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.bits'],
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 108 },
  },
  palette: [
    {
      group: 'monitor',
      order: 2,
      labelKey: 'tools.words.nodes.monitorBits',
      mark: MONITOR_ICONS['monitor.bits'],
      options: () => undefined,
    },
  ],
  copyText: bitsMonitorCopyText,
};
