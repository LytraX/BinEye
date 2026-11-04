import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition } from '../types';
import { ledMonitorCopyText, ledMonitorModel, LedMonitorNode } from './model';

/** The node shows a light, lit when its input is non-zero, and what arrived under it */
export const ledMonitorDefinition: NodeKindDefinition<'monitor.led', LedMonitorNode, void> = {
  ...ledMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: 'tools.words.nodes.monitorLed',
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 156 },
  },
  palette: [
    {
      group: 'monitor',
      order: 3,
      labelKey: 'tools.words.nodes.monitorLed',
      options: () => undefined,
    },
  ],
  copyText: ledMonitorCopyText,
};
