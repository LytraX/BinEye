import { CalculatorNode, CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { NodeKindModel } from '../model-types';
import { createMonitor, monitorPorts } from '../monitor-number/model';

/**
 * A Bits monitor: a read-only grid of its input's bits. It may carry the Number monitor's formats
 * and sign (documents keep them), unused.
 */
export type BitsMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Bits }
> & { converters?: string[]; signed?: boolean };

/**
 * "Copy all values" of a Bits monitor: the width and the bits, most significant first, in groups
 * of 8 (`32 bits: 00000000 00010010 ...`); `null` without a value
 */
export function bitsMonitorCopyText(_node: BitsMonitorNode, value: ComputedValue): string | null {
  if (!value) return null;
  const mask = (1n << BigInt(value.bits)) - 1n;
  const binary = (value.value & mask).toString(2).padStart(value.bits, '0');
  const groups = binary.match(/.{1,8}/g) ?? [];
  return `${value.bits} bits: ${groups.join(' ')}`;
}

export const bitsMonitorModel: NodeKindModel<'monitor.bits', BitsMonitorNode, void> = {
  kind: 'monitor.bits',

  create(at) {
    return createMonitor(at, CalculatorNodeMonitorTypes.Bits);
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
