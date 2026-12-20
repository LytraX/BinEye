import { nanoid } from 'nanoid';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '@shared/tools/words/node-values';
import type { NodeKindModel } from '../model-types';

/** A Switch: a Boolean input that sends one unsigned bit (OPERATION.md, "The Switch node") */
export type SwitchNode = Extract<CalculatorNode, { type: typeof CalculatorNodeTypes.Switch }>;

/** The Switch's value: 1 when on, 0 when off; one bit, unsigned, no stored width */
export function switchValue(node: SwitchNode): NonNullable<ComputedValue> {
  return { value: node.on ? 1n : 0n, bits: 1, signed: false };
}

/**
 * "Copy all values" of a Switch: `Value: 1` or `Value: 0`. A Switch always has a value, so it is
 * never `null`
 */
export function switchCopyText(node: SwitchNode): string {
  return `Value: ${node.on ? 1 : 0}`;
}

export const switchModel: NodeKindModel<'switch', SwitchNode, void> = {
  kind: 'switch',

  create({ x, y }) {
    // Off: the state where the sheet says nothing; `create` is the only code that picks a state
    return { id: nanoid(), type: CalculatorNodeTypes.Switch, x, y, on: false };
  },

  ports() {
    return [
      {
        id: 'output',
        type: 'transmitter',
        x: 1,
        y: 0.5,
        dataType: 'number',
      },
    ];
  },

  compute(node) {
    return [['output', switchValue(node)]];
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },
};
