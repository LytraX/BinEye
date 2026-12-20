import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { BitInt } from '@shared/tools/words/bitint';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { ColorMonitor } from '@/words/ui/monitors/color-monitor/color-monitor';
import { BitsMapper } from '@ui/controls/bits-mapper';
import { LedMonitor } from '@/words/ui/monitors/led-monitor/led-monitor';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useNumberMonitorHandler } from './use-number-monitor-handler';
import { MONITOR_ICONS } from './monitor-icon';
import { LedColorSelect } from './led-color-select';
import { isKind, kindOf } from '@shared/tools/words/node-types/models';
import {
  MonitorEmptyState,
  MonitorKind,
  monitorEmptyState,
  monitorPorts,
  NUMBER_MONITOR_DEFAULT_CONVERTERS,
} from '@shared/tools/words/node-types/monitor-number/model';
import { colorMonitorColor } from '@shared/tools/words/node-types/monitor-color/model';
import { isLedLit, ledChip, ledColorOf } from '@shared/tools/words/node-types/monitor-led/model';
import { nodeTitle } from '@shared/tools/words/node-titles';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { HeaderIcon, HeaderMark } from '@features/node-canvas/nodes/header-mark';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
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
  const updateLedMonitorColor = useCalculatorStore(state => state.updateLedMonitorColor);
  const kind = kindOf(node) as MonitorKind;
  const Icon = MONITOR_ICONS[kind];
  const title = nodeTitle(node);
  const emptyState = monitorEmptyState(kind, value);

  const bitIntValue = useMemo(() => {
    if (!value) return null;
    return new BitInt(value.value, value.bits);
  }, [value]);
  const color = useMemo(() => colorMonitorColor(value), [value]);

  const showsBits = isKind(node, 'monitor.bits') && value !== null;

  const titleRef = useRef<HTMLSpanElement>(null);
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
          {showsBits && value ? (
            // The Bits mapper's grid, read-only, at the input's width
            <div className={styles.bitsGrid}>
              <BitsMapper bits={value.bits} intValue={value.value} readOnly />
            </div>
          ) : (
            <div className={styles.container}>
              {isKind(node, 'monitor.led') && (
                // No value is an unlit lens and `?`, so it never reads as off
                <>
                  <LedMonitor
                    color={ledColorOf(node)}
                    lit={isLedLit(value)}
                    chip={ledChip(value)}
                  />
                  {/* The option column under the light; a setting, exported as read-only state
                      with the chevron skipped (EXPORT.md, open question 1) */}
                  <div className={styles.ledOptions}>
                    <span className={styles.ledOptionLabel}>{t('tools.words.nodes.ledColor')}</span>
                    <LedColorSelect
                      color={ledColorOf(node)}
                      onColor={color => updateLedMonitorColor(node.id, color)}
                    />
                  </div>
                </>
              )}
              {emptyState && !isKind(node, 'monitor.led') && (
                <div className={styles.empty}>{t(EMPTY_STATE_TEXT[emptyState])}</div>
              )}
              {isKind(node, 'monitor.number') && bitIntValue && (
                <NumberMonitor
                  value={bitIntValue}
                  converters={node.converters ?? NUMBER_MONITOR_DEFAULT_CONVERTERS}
                  signed={node.signed ?? true}
                  floatFormat={value?.float}
                  onSignChange={handleSignChange}
                />
              )}
              {isKind(node, 'monitor.color') && color && <ColorMonitor color={color} />}
            </div>
          )}
        </div>
      </NodeBody>
    </NodeShell>
  );
};

export const MonitorNode = React.memo(MonitorNodeComponent);
