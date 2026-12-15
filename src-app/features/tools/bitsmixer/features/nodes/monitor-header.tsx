import { HeaderIcon } from '@features/node-canvas/nodes/header-mark';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { MonitorIcon, type MonitorKind } from './monitor-icon';
import { categoryColor } from './category-colour';
import { headerTextColor, nodeTitle } from './node-look';

export function monitorHeader(node: Extract<BmUiNode, { kind: MonitorKind }>, hint: string) {
  return {
    accent: categoryColor('monitor'),
    textColor: headerTextColor(node),
    title: nodeTitle(node),
    icon: (
      <HeaderIcon title={hint}>
        <MonitorIcon kind={node.kind} />
      </HeaderIcon>
    ),
  };
}
