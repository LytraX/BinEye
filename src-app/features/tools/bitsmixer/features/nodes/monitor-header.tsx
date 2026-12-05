import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { MonitorIcon, type MonitorKind } from './monitor-icon';
import { categoryColor, headerTextColor, nodeTitle } from './node-look';
import styles from './bm-node.module.scss';

export function monitorHeader(node: Extract<BmUiNode, { kind: MonitorKind }>, hint: string) {
  return {
    accent: categoryColor('monitor'),
    textColor: headerTextColor(node),
    title: nodeTitle(node),
    icon: (
      <span className={styles.viewGlyph} title={hint}>
        <MonitorIcon kind={node.kind} />
      </span>
    ),
  };
}
