import { nanoid } from 'nanoid';
import {
  CalculatorNode,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { NodeKindModel } from '../types';
import { SELECTOR_INPUT_PORT } from '../selector-integer-words/model';

/** Bit Range selector: declared, not implemented yet (an input and a placeholder body) */
export type BitRangeSelectorNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Selector }
> & { selectorType: typeof CalculatorNodeSelectorTypes.BitRange };

export const bitRangeSelectorModel: NodeKindModel<
  'selector.bit-range',
  BitRangeSelectorNode,
  void
> = {
  kind: 'selector.bit-range',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Selector,
      x,
      y,
      selectorType: CalculatorNodeSelectorTypes.BitRange,
    };
  },

  ports() {
    return [{ ...SELECTOR_INPUT_PORT }];
  },

  compute() {
    // No outputs yet
    return [];
  },

  value(_node, ports) {
    return ports?.get('input') ?? null;
  },
};
