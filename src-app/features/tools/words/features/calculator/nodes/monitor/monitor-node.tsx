import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import { isMonitorNode } from '@domain/utils';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { useNumberMonitorHandler } from './use-number-monitor-handler';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import styles from './monitor-node.module.scss';

export interface MonitorNodeProps extends NodeProps {
  value: { value: bigint; bits: BitIntResolution } | null;
}

const MonitorNodeComponent: React.FC<MonitorNodeProps> = ({
  node,
  value,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (!isMonitorNode(node)) {
    throw new Error('MonitorNode can only render nodes of type "monitor"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const { handleSignChange } = useNumberMonitorHandler(node);

  // Get the active point ID from connection state
  const activePointId = baseProps.hoveredPointId
    ? (() => {
        const parts = baseProps.hoveredPointId.split('::');
        if (parts.length === 2 && parts[0] === node.id) {
          const pointId = parts[1];
          return node.connections && node.connections[pointId] ? pointId : null;
        }
        return null;
      })()
    : null;

  const bitIntValue = useMemo(() => {
    if (!value) return null;
    return new BitInt(value.value, value.bits);
  }, [value]);

  return (
    <div
      id={`calc-node-${node.id}`}
      onMouseDown={e => onClick && onClick(e, node.id)}
      className={nodesStyles.root}
      style={
        {
          ...colors.var.definitions,
          left: node.x,
          top: node.y,
          zIndex: zIndex ?? 0,
        } as React.CSSProperties
      }
    >
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {t('tools.words.nodes.monitorNumber')}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        x={node.x}
        y={node.y}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
      >
        <div className={nodesStyles.container}>
          <div className={styles.container}>
            {node.monitorType === CalculatorNodeMonitorTypes.Number && (
              <NumberMonitor
                value={bitIntValue}
                converters={node.converters}
                signed={node.signed}
                onSignChange={handleSignChange}
              />
            )}
            {node.monitorType !== CalculatorNodeMonitorTypes.Number && (
              <div className={styles.empty}>Unsupported Monitor Type</div>
            )}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
