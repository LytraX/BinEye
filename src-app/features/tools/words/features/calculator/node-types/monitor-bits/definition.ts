import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition } from '../types';
import { bitsGridExportContent } from '../monitor-number/export';
import { bitsMonitorCopyText, bitsMonitorModel, BitsMonitorNode } from './model';

/** The node shows its input's bits as a read-only Bits Mapper grid; export draws its bits */
export const bitsMonitorDefinition: NodeKindDefinition<'monitor.bits', BitsMonitorNode, void> = {
  ...bitsMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: 'tools.words.nodes.monitorBits',
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 350, height: 280 },
  },
  palette: [
    {
      group: 'monitor',
      order: 2,
      labelKey: 'tools.words.nodes.monitorBits',
      options: () => undefined,
    },
  ],
  exportContent: bitsGridExportContent,
  copyText: bitsMonitorCopyText,
};
