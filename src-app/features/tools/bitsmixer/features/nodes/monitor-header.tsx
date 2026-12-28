import { HeaderIcon } from '@features/node-canvas/nodes/header-mark';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { MonitorIcon, type MonitorKind } from './monitor-icon';
import { categoryColor } from './category-colour';
import { headerTextColor, viewTitle } from './node-look';

/** `type`: that of the value wired into it, for a view whose title follows it */
export function monitorHeader(
  node: Extract<BmUiNode, { kind: MonitorKind }>,
  hint: string,
  type?: string
) {
  return {
    accent: categoryColor('monitor'),
    textColor: headerTextColor(node),
    title: viewTitle(node, type),
    icon: (
      <HeaderIcon title={hint}>
        <MonitorIcon kind={node.kind} />
      </HeaderIcon>
    ),
  };
}
