/**
 * What each monitor kind shows of its value: one body, drawn in its node and in the monitor sidebar
 * (docs/en/architecture/sheets/calculator/nodes/MONITOR.md). It takes the monitor's settings and not its
 * node, so a node that moves draws no body again.
 */
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TranslationKey } from '@i18n';
import { BitInt } from '@shared/tools/words/bitint';
import type { CalculatorNode, CalculatorNodeId } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '@shared/tools/words/node-values';
import { colorMonitorColor } from '@shared/tools/words/node-types/monitor-color/model';
import { isLedLit, ledChip, ledColorOf } from '@shared/tools/words/node-types/monitor-led/model';
import {
  type MonitorEmptyState,
  type MonitorKind,
  monitorEmptyState,
  NUMBER_MONITOR_DEFAULT_CONVERTERS,
} from '@shared/tools/words/node-types/monitor-number/model';
import { BitsMapper } from '@ui/controls/bits-mapper';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { ColorMonitor } from '@/words/ui/monitors/color-monitor/color-monitor';
import { LedMonitor } from '@/words/ui/monitors/led-monitor/led-monitor';
import { NumberMonitor } from '@/words/ui/monitors/number-monitor/number-monitor';
import { LedColorSelect } from './led-color-select';
import styles from './monitor-node.module.scss';

/** The text of each empty state */
const EMPTY_STATE_TEXT: Record<MonitorEmptyState, TranslationKey> = {
  noValue: 'tools.words.nodes.monitorEmpty.noValue',
  noColorData: 'tools.words.nodes.monitorEmpty.noColorData',
};

/** What a body reads of its node */
export interface MonitorSettings {
  id: CalculatorNodeId;
  converters?: readonly string[];
  signed?: boolean;
  ledColor?: string;
}

export function monitorSettings(node: CalculatorNode): MonitorSettings {
  const { id, converters, signed, ledColor } = node as MonitorSettings;
  return { id, converters, signed, ledColor };
}

export interface MonitorBodyProps extends MonitorSettings {
  kind: MonitorKind;
  value: ComputedValue;
  /** The width there is, in CSS px, outside a node: the body is laid out for it */
  room?: number;
}

/** The padding around a body in the sidebar */
const PADDING = 12;

function MonitorBodyComponent({
  id,
  kind,
  value,
  converters,
  signed,
  ledColor,
  room,
}: MonitorBodyProps) {
  const { t } = useTranslation();
  const updateMonitorNodeSigned = useCalculatorStore(state => state.updateMonitorNodeSigned);
  const updateLedMonitorColor = useCalculatorStore(state => state.updateLedMonitorColor);
  const bitIntValue = useMemo(() => value && new BitInt(value.value, value.bits), [value]);
  const color = useMemo(() => colorMonitorColor(value), [value]);
  const emptyState = monitorEmptyState(kind, value);
  const inNode = room === undefined;

  if (kind === 'monitor.bits' && value)
    return (
      <div className={inNode ? styles.bitsGrid : styles.bitsFit}>
        <BitsMapper bits={value.bits} intValue={value.value} readOnly fit={!inNode} />
      </div>
    );

  return (
    <div className={inNode ? styles.container : styles.containerFit}>
      {kind === 'monitor.led' && (
        // No value is an unlit lens and `?`, so it never reads as off
        <>
          <LedMonitor
            color={ledColorOf({ ledColor })}
            lit={isLedLit(value)}
            chip={ledChip(value)}
          />
          {/* The option column under the light; a setting, exported as read-only state
              with the chevron skipped (EXPORT.md, open question 1) */}
          <div className={styles.ledOptions}>
            <span className={styles.ledOptionLabel}>{t('tools.words.nodes.ledColor')}</span>
            <LedColorSelect
              color={ledColorOf({ ledColor })}
              onColor={next => updateLedMonitorColor(id, next)}
            />
          </div>
        </>
      )}
      {emptyState && kind !== 'monitor.led' && (
        <div className={styles.empty}>{t(EMPTY_STATE_TEXT[emptyState])}</div>
      )}
      {kind === 'monitor.number' && bitIntValue && (
        <NumberMonitor
          value={bitIntValue}
          converters={converters ?? NUMBER_MONITOR_DEFAULT_CONVERTERS}
          signed={signed ?? true}
          floatFormat={value?.float}
          rowWidth={inNode ? undefined : room - 2 * PADDING}
          onSignChange={next => updateMonitorNodeSigned(id, next)}
        />
      )}
      {kind === 'monitor.color' && color && <ColorMonitor color={color} fit={!inNode} />}
    </div>
  );
}

export const MonitorBody = memo(MonitorBodyComponent);
