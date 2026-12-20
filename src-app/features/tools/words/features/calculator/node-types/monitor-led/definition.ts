import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  ledMonitorCopyText,
  ledMonitorModel,
  LedMonitorNode,
} from '@shared/tools/words/node-types/monitor-led/model';

/** The node shows a light, lit when its input is non-zero, and what arrived under it */
export const ledMonitorDefinition: NodeKindDefinition<'monitor.led', LedMonitorNode, void> = {
  ...ledMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.led'],
    ...KIND_LOOKS['monitor.led'],
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: ledMonitorCopyText,
};
