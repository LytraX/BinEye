import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MONITOR_ICONS } from '../../nodes/monitor/monitor-icon';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { colorMonitorCopyText, colorMonitorModel, ColorMonitorNode } from './model';

export const colorMonitorDefinition: NodeKindDefinition<'monitor.color', ColorMonitorNode, void> = {
  ...colorMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.color'],
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 108 },
  },
  palette: [
    {
      group: 'monitor',
      order: 1,
      labelKey: 'tools.words.nodes.monitorColor',
      mark: MONITOR_ICONS['monitor.color'],
      options: () => undefined,
    },
  ],
  copyText: colorMonitorCopyText,
};
