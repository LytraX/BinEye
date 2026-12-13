import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MONITOR_ICONS } from '../../nodes/monitor/monitor-icon';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { numberMonitorCopyText, numberMonitorModel, NumberMonitorNode } from './model';

export const numberMonitorDefinition: NodeKindDefinition<
  'monitor.number',
  NumberMonitorNode,
  void
> = {
  ...numberMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.number'],
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 108 },
  },
  palette: [
    {
      group: 'monitor',
      order: 0,
      labelKey: 'tools.words.nodes.monitorNumber',
      mark: MONITOR_ICONS['monitor.number'],
      options: () => undefined,
    },
  ],
  copyText: numberMonitorCopyText,
};
