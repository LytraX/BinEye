import { CalculatorNode, CalculatorNodeMonitorTypes } from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from '../types';
import { createMonitor, monitorPorts } from '../monitor-number/model';

/** A Color monitor (it may carry the Number monitor's formats and sign, unused) */
export type ColorMonitorNode = Extract<
  CalculatorNode,
  { monitorType: typeof CalculatorNodeMonitorTypes.Color }
> & { converters?: string[]; signed?: boolean };

export const colorMonitorModel: NodeKindModel<'monitor.color', ColorMonitorNode, void> = {
  kind: 'monitor.color',

  create(at) {
    return createMonitor(at, CalculatorNodeMonitorTypes.Color);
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
