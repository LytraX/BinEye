import { nanoid } from 'nanoid';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMonitorType,
  CalculatorNodeMonitorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import {
  numberMonitorRowText,
  numberMonitorRows,
} from '@/words/ui/monitors/number-monitor/number-monitor-rows';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { ComputedValue } from '../../hooks/use-node-values';
import type { NodeKindModel } from '../types';

export type NumberMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Number }
>;

/**
 * A new monitor of any monitor kind. Every monitor gets the Number monitor's formats and sign
 * (as the monitor menu always did; documents keep them on every monitor type).
 */
export function createMonitor<T extends CalculatorNodeMonitorType>(
  { x, y }: { x: number; y: number },
  monitorType: T
) {
  return {
    id: nanoid(),
    type: CalculatorNodeTypes.Monitor,
    x,
    y,
    monitorType,
    converters: [...DefaultIntConverters],
    signed: true,
  };
}

/** The monitor's input (every monitor kind has the same one); monitors have no outputs */
export function monitorPorts(): ConnectionPointDefinition[] {
  return [
    {
      id: 'input',
      type: 'receiver',
      x: 0,
      y: 0.5,
      dataType: 'number',
    },
  ];
}

/** The monitor kinds (they share the input, the component and the menu) */
export type MonitorKind = 'monitor.number' | 'monitor.color' | 'monitor.bits' | 'monitor.led';

/** Why a monitor shows its empty state instead of a value: no value, or a value it can't show */
export type MonitorEmptyState = 'noValue' | 'noColorData';

/** Bits a Color monitor needs: it shows the input's first 32-bit color */
export const COLOR_MONITOR_BITS = 32;

/**
 * Whether a monitor of `kind` shows its empty state for `value`, and why; `null` when it shows the
 * value. No value is an unconnected monitor or an input that sends none (an invalid source).
 */
export function monitorEmptyState(
  kind: MonitorKind,
  value: ComputedValue
): MonitorEmptyState | null {
  if (!value) return 'noValue';
  if (kind === 'monitor.color' && value.bits < COLOR_MONITOR_BITS) return 'noColorData';
  return null;
}

/** A Number monitor without stored formats shows the defaults (as the menu creates it) */
export const NUMBER_MONITOR_DEFAULT_CONVERTERS: readonly string[] = [...DefaultIntConverters];

/**
 * "Copy all values" of a Number monitor: one `<label>: <value>` line per row it shows (the
 * decimal value, then its formats); `null` without a value
 */
export function numberMonitorCopyText(
  node: NumberMonitorNode,
  value: ComputedValue
): string | null {
  if (!value) return null;
  const rows = numberMonitorRows(
    node.converters ?? NUMBER_MONITOR_DEFAULT_CONVERTERS,
    node.signed ?? true
  );
  return rows
    .map(row => {
      const { label, value: text } = numberMonitorRowText(
        row,
        value.value,
        value.bits,
        value.float
      );
      // Upper-cased like the labels on screen (CSS `text-transform`)
      return `${label.toUpperCase()}: ${text}`;
    })
    .join('\n');
}

export const numberMonitorModel: NodeKindModel<'monitor.number', NumberMonitorNode, void> = {
  kind: 'monitor.number',

  create(at) {
    return createMonitor(at, CalculatorNodeMonitorTypes.Number);
  },

  ports: monitorPorts,

  compute() {
    // Monitors only receive
    return [];
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },
};
