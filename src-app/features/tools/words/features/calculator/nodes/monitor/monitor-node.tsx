import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { BitInt } from '@shared/data-access/bitint';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { ColorMonitor } from '@/words/ui/monitors/color-monitor/color-monitor';
import { BitsMapper } from '@/words/ui/mappers/bits-mapper';
import { useNumberMonitorHandler } from './use-number-monitor-handler';
import { isKind, kindOf } from '../../node-types/models';
import {
  MonitorEmptyState,
  MonitorKind,
  monitorEmptyState,
  monitorPorts,
  NUMBER_MONITOR_DEFAULT_CONVERTERS,
} from '../../node-types/monitor-number/model';
import { colorMonitorColor } from '../../node-types/monitor-color/model';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import styles from './monitor-node.module.scss';

/** The text of each empty state */
const EMPTY_STATE_TEXT: Record<MonitorEmptyState, TranslationKey> = {
  noValue: 'tools.words.nodes.monitorEmpty.noValue',
  noColorData: 'tools.words.nodes.monitorEmpty.noColorData',
};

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
  const { handleSignChange } = useNumberMonitorHandler(node);
  const emptyState = monitorEmptyState(kindOf(node) as MonitorKind, value);

  const bitIntValue = useMemo(() => {
    if (!value) return null;
    return new BitInt(value.value, value.bits);
  }, [value]);
  const color = useMemo(() => colorMonitorColor(value), [value]);

  const showsBits = isKind(node, 'monitor.bits') && value !== null;

  return (
    <NodeShell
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
          {showsBits && value ? (
            // The Bits mapper's grid, read-only, at the input's width
            <div className={styles.bitsGrid}>
              <BitsMapper bits={value.bits} intValue={value.value} readOnly />
            </div>
          ) : (
            <div className={styles.container}>
              {emptyState && <div className={styles.empty}>{t(EMPTY_STATE_TEXT[emptyState])}</div>}
              {isKind(node, 'monitor.number') && bitIntValue && (
                <NumberMonitor
                  value={bitIntValue}
                  converters={node.converters ?? NUMBER_MONITOR_DEFAULT_CONVERTERS}
                  signed={node.signed ?? true}
                  onSignChange={handleSignChange}
                />
              )}
              {isKind(node, 'monitor.color') && color && <ColorMonitor color={color} />}
            </div>
          )}
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
