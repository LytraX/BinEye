import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition } from '../types';
import { bitsGridExportContent } from './export';
import { numberMonitorCopyText, numberMonitorModel, NumberMonitorNode } from './model';

export const numberMonitorDefinition: NodeKindDefinition<
  'monitor.number',
  NumberMonitorNode,
  void
> = {
  ...numberMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: 'tools.words.nodes.monitorNumber',
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 108 },
  },
  palette: [
    {
      group: 'monitor',
      order: 0,
      labelKey: 'tools.words.nodes.monitorNumber',
      options: () => undefined,
    },
  ],
  exportContent: bitsGridExportContent,
  copyText: numberMonitorCopyText,
};
