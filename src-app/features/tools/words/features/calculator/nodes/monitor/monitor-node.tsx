import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { MONITOR_ICONS } from './monitor-icon';
import { MonitorBody, monitorSettings } from './monitor-body';
import { isKind, kindOf } from '@shared/tools/words/node-types/models';
import { MonitorKind, monitorPorts } from '@shared/tools/words/node-types/monitor-number/model';
import { nodeTitle } from '@shared/tools/words/node-titles';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { HeaderIcon, HeaderMark } from '@features/node-canvas/nodes/header-mark';
import { NodeFrame } from '../base/node-frame';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';

/** A Bits monitor is as wide as a Bits mapper */
const BITS_MONITOR_MIN_WIDTH = 360;

const MonitorNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Monitor) {
    throw new Error('MonitorNode can only render nodes of type "monitor"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  // Every monitor kind has the same input
  const connectionDefinitions = useMemo(() => monitorPorts(), []);
  const kind = kindOf(node) as MonitorKind;
  const Icon = MONITOR_ICONS[kind];
  const title = nodeTitle(node);

  const showsBits = isKind(node, 'monitor.bits') && value !== null;

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeFrame
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={
        {
          ...colors.var.definitions,
          ...(showsBits ? { minWidth: BITS_MONITOR_MIN_WIDTH } : {}),
        } as React.CSSProperties
      }
    >
      <NodeHeader
        titleRef={titleRef}
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        <HeaderMark>
          <HeaderIcon title={title === t(titleKey) ? undefined : t(titleKey)}>
            <Icon aria-hidden />
          </HeaderIcon>
        </HeaderMark>
        {title}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
      >
        <div className={nodesStyles.container}>
          <MonitorBody {...monitorSettings(node)} kind={kind} value={value} />
        </div>
      </NodeBody>
    </NodeFrame>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
