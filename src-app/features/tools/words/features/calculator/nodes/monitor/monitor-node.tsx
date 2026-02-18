import React, { useMemo } from 'react';
import { CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import { isMonitorNode } from '@domain/utils';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { ColorMonitor } from '@/words/ui/monitors/color-monitor/color-monitor';
import { useNumberMonitorHandler } from './use-number-monitor-handler';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';
import { useActivePointId } from '../use-active-point-id';
import { NodeHeader } from '../base/node-header';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useMonitorNodeHandler } from './use-monitor-node-handler';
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

  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const { title } = useMonitorNodeHandler(node);
  const { handleSignChange } = useNumberMonitorHandler(node);
  const activePointId = useActivePointId(baseProps.hoveredPointId, node);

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
        {title}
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
            {node.monitorType === CalculatorNodeMonitorTypes.Color && (
              <ColorMonitor value={bitIntValue} />
            )}
            {node.monitorType !== CalculatorNodeMonitorTypes.Number &&
              node.monitorType !== CalculatorNodeMonitorTypes.Color && (
                <div className={styles.empty}>Unsupported Monitor Type</div>
              )}
          </div>
        </div>
      </BaseNode>
    </div>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
