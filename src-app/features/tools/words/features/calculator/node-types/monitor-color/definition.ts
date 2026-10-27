import { renderColorCircleContent } from '../../export/export-content';
import { MonitorNode } from '../../nodes/monitor/monitor-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import type { NodeKindDefinition } from '../types';
import { colorMonitorCopyText, colorMonitorModel, ColorMonitorNode } from './model';

export const colorMonitorDefinition: NodeKindDefinition<'monitor.color', ColorMonitorNode, void> = {
  ...colorMonitorModel,
  view: {
    component: MonitorNode,
    titleKey: 'tools.words.nodes.monitorColor',
    colorToken: 'monitor',
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 202, height: 108 },
  },
  palette: [
    {
      group: 'monitor',
      order: 1,
      labelKey: 'tools.words.nodes.monitorColor',
      options: () => undefined,
    },
  ],
  exportContent: {
    bodyHeight(_node, _nodeWidth, value) {
      if (!value) return 60;
      return 100;
    },

    render(_node, dims, { value }) {
      return renderColorCircleContent(value, dims);
    },
  },
  copyText: colorMonitorCopyText,
};
