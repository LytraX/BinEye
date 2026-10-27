import { nanoid } from 'nanoid';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeMonitorType,
  CalculatorNodeMonitorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '../../helpers/connection-helpers';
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
