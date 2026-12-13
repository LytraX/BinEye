import { SwitchNode as SwitchNodeComponent } from '../../nodes/switch/switch-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { switchCopyText, switchModel, SwitchNode } from './model';

export const switchDefinition: NodeKindDefinition<'switch', SwitchNode, void> = {
  ...switchModel,
  view: {
    component: SwitchNodeComponent,
    titleKey: NODE_TITLE_KEYS.switch,
    colorToken: 'number',
    // Copy All Values and Remove: the monitors' menu (it adds formats only for Number monitors)
    moreMenu: MonitorNodeMoreMenu,
    minSize: { width: 200, height: 86 },
  },
  palette: [
    {
      // After Number and Number Link: the group that puts a value on the sheet
      group: 'number',
      order: 2,
      labelKey: 'tools.words.nodes.switch',
      options: () => undefined,
    },
  ],
  copyText: switchCopyText,
};
