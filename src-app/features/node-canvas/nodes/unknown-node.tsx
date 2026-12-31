import React, { useMemo } from 'react';
import { themeCssColor } from '@shared/theme/theme';
import { BaseNode } from './base-node';
import { useTranslation } from 'react-i18next';
import { LuEllipsisVertical, LuX } from 'react-icons/lu';
import { CutHint } from '@ui/controls/hint-tooltip';
import { CopyIndicator } from '@ui/copy-feedback';
import { NodeHeader } from './node-header';
import { NodeShell } from './node-shell';
import { selectedOutline } from './selected-outline';
import type { NodeProps } from './types';
import nodesStyles from './nodes.module.scss';
import styles from './unknown-node.module.scss';

const NO_PORTS: [] = [];

export interface UnknownNodeProps extends NodeProps {
  /** The node's kind, as the document names it (`composer`, `monitor.graph`): the header */
  kindName: string;
  /** The body's text (translated) */
  text: string;
  /** Opens the node's menu, from its header's More button */
  onMore?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** A right-click on its header, where the tool's nodes open their menu with one */
  onHeaderContextMenu?: (e: React.MouseEvent) => void;
  /** Selected: the outline in this colour */
  selectedColor?: string;
  /** Whether that menu is open */
  moreOpen?: boolean;
}

/**
 * Placeholder for a node whose kind (type or subtype) this version doesn't know. The tool keeps it
 * as it was read; here it is a plain frame with its kind's name, or its own, that can be moved and
 * deleted. It has no ports, so its connections are kept but not drawn.
 */
const UnknownNodeComponent: React.FC<UnknownNodeProps> = ({
  node,
  kindName,
  text,
  onMore,
  onHeaderContextMenu,
  moreOpen = false,
  selectedColor,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  const { t } = useTranslation();
  const style = useMemo(
    () =>
      ({
        '--node-text-color': themeCssColor('nodeCanvas.nodes.text'),
        '--node-background-color': themeCssColor('nodeCanvas.nodes.background'),
        '--node-header-color': themeCssColor('nodeCanvas.nodes.unknown'),
        '--node-accent-color': themeCssColor('nodeCanvas.lines.normal'),
        ...(selectedColor ? selectedOutline(selectedColor) : {}),
      }) as React.CSSProperties,
    [selectedColor]
  );

  return (
    <NodeShell node={node} zIndex={zIndex} onClick={onClick} style={style}>
      <div onContextMenu={onHeaderContextMenu}>
        <NodeHeader
          nodeId={node.id}
          textColor="var(--node-text-color)"
          spacePressed={baseProps.spacePressed}
          onDragStart={baseProps.onDragStart}
          actions={{
            left: onMore
              ? [
                  {
                    id: 'more',
                    icon: (
                      <CopyIndicator>
                        <LuEllipsisVertical />
                      </CopyIndicator>
                    ),
                    hint: t('ui.more'),
                    menuExpanded: moreOpen,
                    onClick: onMore,
                  },
                ]
              : [],
            right: onDelete
              ? [
                  {
                    id: 'close',
                    icon: <LuX />,
                    hint: t('ui.close'),
                    onClick: e => onDelete(e, node.id),
                  },
                ]
              : [],
          }}
        >
          <span className={styles.title}>
            {kindName}
            <CutHint text={() => kindName} />
          </span>
        </NodeHeader>
      </div>
      <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={NO_PORTS}>
        <div className={nodesStyles.container}>
          <div className={styles.body}>{text}</div>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const UnknownNode = React.memo(UnknownNodeComponent);
