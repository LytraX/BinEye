import { CalculatorNode, CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from '../types';
import { createMonitor, monitorPorts } from '../monitor-number/model';

/**
 * A Bits monitor: declared, its component is a later task (the node shows "Unsupported Monitor
 * Type"; export draws its bits). It may carry the Number monitor's formats and sign, unused.
 */
export type BitsMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Bits }
> & { converters?: string[]; signed?: boolean };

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
