import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { ColorMonitor } from '@/words/ui/monitors/color-monitor/color-monitor';
import { useNumberMonitorHandler } from './use-number-monitor-handler';
import { isKind } from '../../node-types/models';
import { monitorPorts } from '../../node-types/monitor-number/model';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import styles from './monitor-node.module.scss';

/** A Number monitor without stored formats shows the defaults (as the menu creates it) */
const DEFAULT_CONVERTERS = [...DefaultIntConverters];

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
  const { handleSignChange } = useNumberMonitorHandler(node);

  const bitIntValue = useMemo(() => {
    if (!value) return null;
    return new BitInt(value.value, value.bits);
  }, [value]);

  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={colors.var.definitions as React.CSSProperties}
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
        {t(titleKey)}
      </NodeHeader>

      <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={connectionDefinitions}>
        <div className={nodesStyles.container}>
          <div className={styles.container}>
            {isKind(node, 'monitor.number') && (
              <NumberMonitor
                value={bitIntValue}
                converters={node.converters ?? DEFAULT_CONVERTERS}
                signed={node.signed ?? true}
                onSignChange={handleSignChange}
              />
            )}
            {isKind(node, 'monitor.color') && <ColorMonitor value={bitIntValue} />}
            {isKind(node, 'monitor.bits') && (
              <div className={styles.empty}>Unsupported Monitor Type</div>
            )}
          </div>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
