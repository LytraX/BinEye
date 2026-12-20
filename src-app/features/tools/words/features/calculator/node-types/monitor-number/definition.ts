import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '@shared/tools/words/node-titles';
import type { NodeKindDefinition } from '../types';
import {
  numberMonitorCopyText,
  numberMonitorModel,
  NumberMonitorNode,
} from '@shared/tools/words/node-types/monitor-number/model';

export const numberMonitorDefinition: NodeKindDefinition<
  'monitor.number',
  NumberMonitorNode,
  void
> = {
  ...numberMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: NODE_TITLE_KEYS['monitor.number'],
    ...KIND_LOOKS['monitor.number'],
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: numberMonitorCopyText,
};
