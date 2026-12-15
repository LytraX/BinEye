import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { colorMonitorCopyText, colorMonitorModel, ColorMonitorNode } from './model';

export const colorMonitorDefinition: NodeKindDefinition<'monitor.color', ColorMonitorNode, void> = {
  ...colorMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.color'],
    ...KIND_LOOKS['monitor.color'],
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: colorMonitorCopyText,
};
