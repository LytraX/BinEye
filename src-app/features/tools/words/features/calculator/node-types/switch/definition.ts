import { SwitchNode as SwitchNodeComponent } from '../../nodes/switch/switch-node';
import { MonitorNodeMoreMenu } from '../../nodes/monitor/monitor-node-more-menu';
import { KIND_LOOKS } from '../kind-looks';
import { NODE_TITLE_KEYS } from '../node-titles';
import type { NodeKindDefinition } from '../types';
import { switchCopyText, switchModel, SwitchNode } from './model';

export const switchDefinition: NodeKindDefinition<'switch', SwitchNode, void> = {
  ...switchModel,
  view: {
    component: SwitchNodeComponent,
    titleKey: NODE_TITLE_KEYS.switch,
    ...KIND_LOOKS.switch,
    // Copy All Values and Remove: the monitors' menu (it adds formats only for Number monitors)
    moreMenu: MonitorNodeMoreMenu,
  },
  copyText: switchCopyText,
};
